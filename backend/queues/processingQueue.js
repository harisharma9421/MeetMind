import * as jobModel from '../models/jobModel.js';
import { query } from '../config/db.js';
import { publishJobEvent } from '../services/jobEvents.js';

let runnerFn = null;
const activeJobs = new Set();
const activeTranscriptions = new Set();
const abortControllers = new Map();
const pendingQueue = [];

export function registerJobRunner(fn) {
  runnerFn = fn;
  drainQueue();
}

export function registerJobAbortController(jobId, controller) {
  if (!jobId) return;
  abortControllers.set(jobId, controller);
}

export function clearJobAbortController(jobId) {
  if (!jobId) return;
  abortControllers.delete(jobId);
}

function generalConcurrencyLimit() {
  return Math.max(1, Number(process.env.JOB_CONCURRENCY) || 2);
}

function transcriptionConcurrencyLimit() {
  return Math.max(1, Number(process.env.TRANSCRIPTION_CONCURRENCY) || 1);
}

function drainQueue() {
  if (!runnerFn) return;
  const maxGeneral = generalConcurrencyLimit();
  const maxAsr = transcriptionConcurrencyLimit();

  for (let i = 0; i < pendingQueue.length && activeJobs.size < maxGeneral; ) {
    const job = pendingQueue[i];
    if (!job || activeJobs.has(job.id)) {
      pendingQueue.splice(i, 1);
      continue;
    }
    const isAsr = job.job_type === 'transcription' || job.job_type === 'diarization';
    if (isAsr && activeTranscriptions.size >= maxAsr) {
      i += 1;
      continue;
    }

    pendingQueue.splice(i, 1);
    activeJobs.add(job.id);
    if (isAsr) activeTranscriptions.add(job.id);

    setImmediate(() => {
      Promise.resolve(runnerFn(job))
        .catch(() => {})
        .finally(() => {
          activeJobs.delete(job.id);
          activeTranscriptions.delete(job.id);
          abortControllers.delete(job.id);
          drainQueue();
        });
    });
  }
}

export async function getQueueMetrics() {
  try {
    const { rows } = await query(
      `SELECT status, COUNT(*)::int AS count
         FROM processing_jobs
        WHERE status IN ('queued', 'processing', 'paused', 'completed', 'failed', 'cancelled')
        GROUP BY status`,
    );
    const counts = { waiting: 0, active: 0, paused: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const r of rows) {
      if (r.status === 'queued') counts.waiting = r.count;
      else if (r.status === 'processing') counts.active = r.count;
      else if (r.status in counts) counts[r.status] = r.count;
    }
    return {
      mode: 'postgresql-local',
      status: 'ok',
      inFlight: activeJobs.size,
      activeTranscriptions: activeTranscriptions.size,
      transcriptionConcurrency: transcriptionConcurrencyLimit(),
      pendingInMemory: pendingQueue.length,
      counts,
    };
  } catch (error) {
    return {
      mode: 'postgresql-local',
      status: 'unavailable',
      error: error.message,
      inFlight: activeJobs.size,
      pendingInMemory: pendingQueue.length,
      counts: {},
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
    stageLabel: 'Queued for local async processing',
    payload,
  });

  if (deduplicated) {
    return { job, deduplicated: true, mode: 'postgresql-local' };
  }

  publishJobEvent({
    jobId: job.id,
    meetingId: job.meeting_id,
    workspaceId: job.workspace_id,
    jobType: job.job_type,
    status: 'queued',
    stage: 'queued',
    progress: 0,
    message: 'Job queued in PostgreSQL',
  });

  pendingQueue.push(job);
  drainQueue();
  return { job, deduplicated: false, mode: 'postgresql-local' };
}

export async function cancelBackgroundJob(job) {
  const cancelled = await jobModel.cancelJob(job.id, job.workspace_id);
  if (!cancelled) return null;

  const idx = pendingQueue.findIndex((item) => item.id === cancelled.id);
  if (idx !== -1) pendingQueue.splice(idx, 1);

  const controller = abortControllers.get(cancelled.id);
  if (controller) {
    try {
      controller.abort('Job cancelled by user');
    } catch {
      // Ignore abort notification error
    }
  }

  publishJobEvent({
    jobId: cancelled.id,
    meetingId: cancelled.meeting_id,
    workspaceId: cancelled.workspace_id,
    jobType: cancelled.job_type,
    status: 'cancelled',
    stage: 'cancelled',
    progress: cancelled.progress_pct,
    message: 'Job cancellation requested',
  });
  return cancelled;
}
