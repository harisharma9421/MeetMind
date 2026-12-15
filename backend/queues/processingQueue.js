import { Queue } from 'bullmq';
import { checkRedisHealth, createRedisConnection } from '../config/redis.js';
import * as jobModel from '../models/jobModel.js';
import { publishJobEvent } from '../services/jobEvents.js';
import { httpError } from '../utils/httpError.js';

export const TRANSCRIPTION_QUEUE = 'meetmind-transcription';
export const AI_QUEUE = 'meetmind-ai';

let transcriptionQueue = null;
let aiQueue = null;
let inlineRunner = null;

export function registerInlineRunner(runnerFn) {
  inlineRunner = runnerFn;
}

function queueConnection() {
  return createRedisConnection({ maxRetriesPerRequest: null });
}

export function getQueues() {
  if (!transcriptionQueue) {
    transcriptionQueue = new Queue(TRANSCRIPTION_QUEUE, {
      connection: queueConnection(),
    });
    transcriptionQueue.on('error', () => {});
  }
  if (!aiQueue) {
    aiQueue = new Queue(AI_QUEUE, {
      connection: queueConnection(),
    });
    aiQueue.on('error', () => {});
  }
  return { transcriptionQueue, aiQueue };
}

export async function getQueueMetrics() {
  const redis = await checkRedisHealth();
  if (redis.status !== 'ok') {
    return {
      redis,
      bullmq: 'unavailable',
      queues: {},
    };
  }
  try {
    const { transcriptionQueue: tq, aiQueue: aq } = getQueues();
    const [tCounts, aCounts] = await Promise.all([
      tq.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      aq.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    ]);
    return {
      redis,
      bullmq: 'ok',
      queues: {
        [TRANSCRIPTION_QUEUE]: tCounts,
        [AI_QUEUE]: aCounts,
      },
    };
  } catch (error) {
    return {
      redis,
      bullmq: 'unavailable',
      error: error.message,
      queues: {},
    };
  }
}

export async function enqueueBackgroundJob({
  workspaceId,
  meetingId = null,
  requestedBy = null,
  jobType,
  idempotencyKey = null,
  payload = {},
}) {
  const { job, deduplicated } = await jobModel.createOrGetJob({
    workspaceId,
    meetingId,
    requestedBy,
    jobType,
    idempotencyKey,
    stageLabel: 'Queued for background processing',
    payload,
  });

  if (deduplicated) {
    return { job, deduplicated: true };
  }

  publishJobEvent({
    jobId: job.id,
    meetingId: job.meeting_id,
    workspaceId: job.workspace_id,
    jobType: job.job_type,
    status: 'queued',
    stage: 'queued',
    progress: 0,
    message: 'Job queued',
  });

  const maxAttempts = Math.max(1, Number(process.env.JOB_MAX_ATTEMPTS) || 3);
  const useInline = process.env.JOB_QUEUE_MODE === 'inline';

  const redisHealth = useInline ? { status: 'inline' } : await checkRedisHealth();
  if (redisHealth.status !== 'ok') {
    if (useInline && inlineRunner) {
      void inlineRunner(job);
      return { job, deduplicated: false, mode: 'inline' };
    }
    await jobModel.updateJobProgress(job.id, {
      status: 'failed',
      stageLabel: 'Queue unavailable',
      errorMessage: 'Redis background queue is unavailable. Start Redis (e.g. docker compose up -d redis).',
      completed: true,
    });
    publishJobEvent({
      jobId: job.id,
      meetingId: job.meeting_id,
      workspaceId: job.workspace_id,
      status: 'failed',
      stage: 'queue_error',
      progress: 0,
      message: 'Redis background queue is unavailable.',
    });
    throw httpError(503, 'Background job queue (Redis) is unavailable. Start Redis and try again.');
  }

  const isHeavyMedia = ['media_validation', 'transcription', 'diarization'].includes(jobType);
  const { transcriptionQueue: tq, aiQueue: aq } = getQueues();
  const targetQueue = isHeavyMedia ? tq : aq;

  const bullJob = await targetQueue.add(
    jobType,
    { jobId: job.id, workspaceId, meetingId, requestedBy, jobType, payload },
    {
      jobId: `mm-${job.id}`,
      attempts: maxAttempts,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 200 },
    },
  );

  const updated = await jobModel.attachQueueJobId(job.id, bullJob.id);
  return { job: updated || job, deduplicated: false, mode: 'bullmq' };
}

export async function cancelBackgroundJob(job) {
  const cancelled = await jobModel.cancelJob(job.id, job.workspace_id);
  if (!cancelled) return null;

  if (job.queue_job_id) {
    try {
      const { transcriptionQueue: tq, aiQueue: aq } = getQueues();
      const q = ['media_validation', 'transcription', 'diarization'].includes(job.job_type) ? tq : aq;
      const bullJob = await q.getJob(job.queue_job_id);
      if (bullJob) {
        const state = await bullJob.getState();
        if (state === 'waiting' || state === 'delayed') {
          await bullJob.remove();
        }
      }
    } catch {
      // Cooperative cancellation flag in PostgreSQL handles active jobs.
    }
  }

  publishJobEvent({
    jobId: cancelled.id,
    meetingId: cancelled.meeting_id,
    workspaceId: cancelled.workspace_id,
    status: 'cancelled',
    stage: 'cancelled',
    progress: cancelled.progress_pct,
    message: 'Job cancelled',
  });
  return cancelled;
}
