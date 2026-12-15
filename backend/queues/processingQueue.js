import * as jobModel from '../models/jobModel.js';
import { query } from '../config/db.js';
import { publishJobEvent } from '../services/jobEvents.js';

let runnerFn = null;
const activeJobs = new Set();
const pendingQueue = [];

export function registerJobRunner(fn) {
  runnerFn = fn;
  drainQueue();
}

function concurrencyLimit() {
  return Math.max(1, Number(process.env.JOB_CONCURRENCY) || 2);
}

function drainQueue() {
  if (!runnerFn) return;
  const limit = concurrencyLimit();
  while (activeJobs.size < limit && pendingQueue.length > 0) {
    const job = pendingQueue.shift();
    if (!job || activeJobs.has(job.id)) continue;
    activeJobs.add(job.id);
    setImmediate(() => {
      Promise.resolve(runnerFn(job))
        .catch(() => {})
        .finally(() => {
          activeJobs.delete(job.id);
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
        WHERE status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')
        GROUP BY status`,
    );
    const counts = { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const r of rows) {
      if (r.status === 'queued') counts.waiting = r.count;
      else if (r.status === 'processing') counts.active = r.count;
      else if (r.status in counts) counts[r.status] = r.count;
    }
    return {
      mode: 'postgresql-local',
      status: 'ok',
      inFlight: activeJobs.size,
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
