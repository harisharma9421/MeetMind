import { query } from '../config/db.js';

const JOB_COLUMNS = `
  id, workspace_id, meeting_id, requested_by, job_type, queue_job_id, idempotency_key,
  status, progress_pct, stage_label, attempts, error_message, payload, telemetry,
  started_at, completed_at, created_at, updated_at
`;

export async function createOrGetJob({
  workspaceId,
  meetingId = null,
  requestedBy = null,
  jobType,
  idempotencyKey = null,
  stageLabel = 'Queued',
  payload = {},
}) {
  if (idempotencyKey) {
    const existing = await query(
      `SELECT ${JOB_COLUMNS}
       FROM processing_jobs
       WHERE idempotency_key = $1 AND status IN ('queued', 'active', 'processing')`,
      [idempotencyKey],
    );
    if (existing.rows[0]) {
      return { job: existing.rows[0], deduplicated: true };
    }
  }

  const result = await query(
    `INSERT INTO processing_jobs (
       workspace_id, meeting_id, requested_by, job_type, idempotency_key,
       status, progress_pct, stage_label, payload
     )
     VALUES ($1, $2, $3, $4, $5, 'queued', 0, $6, $7::jsonb)
     ON CONFLICT (idempotency_key) DO UPDATE
     SET status = CASE
           WHEN processing_jobs.status IN ('failed', 'cancelled', 'completed', 'paused') THEN 'queued'
           ELSE processing_jobs.status
         END,
         progress_pct = CASE
           WHEN processing_jobs.status IN ('failed', 'cancelled', 'completed', 'paused') THEN 0
           ELSE processing_jobs.progress_pct
         END,
         stage_label = CASE
           WHEN processing_jobs.status IN ('failed', 'cancelled', 'completed', 'paused') THEN EXCLUDED.stage_label
           ELSE processing_jobs.stage_label
         END,
         error_message = CASE
           WHEN processing_jobs.status IN ('failed', 'cancelled', 'completed', 'paused') THEN NULL
           ELSE processing_jobs.error_message
         END,
         payload = EXCLUDED.payload,
         updated_at = NOW()
     RETURNING ${JOB_COLUMNS}`,
    [workspaceId, meetingId, requestedBy, jobType, idempotencyKey, stageLabel, JSON.stringify(payload || {})],
  );
  return { job: result.rows[0], deduplicated: false };
}

export async function attachQueueJobId(jobId, queueJobId) {
  const result = await query(
    `UPDATE processing_jobs SET queue_job_id = $1, updated_at = NOW() WHERE id = $2 RETURNING ${JOB_COLUMNS}`,
    [String(queueJobId), jobId],
  );
  return result.rows[0] || null;
}

export async function updateJobProgress(jobId, { status, progressPct, stageLabel, attempts, errorMessage, telemetry, started, completed }) {
  const result = await query(
    `UPDATE processing_jobs
     SET status = COALESCE($1, status),
         progress_pct = COALESCE($2, progress_pct),
         stage_label = COALESCE($3, stage_label),
         attempts = COALESCE($4, attempts),
         error_message = CASE WHEN $5::boolean THEN $6 ELSE error_message END,
         telemetry = CASE WHEN $7::boolean THEN COALESCE(telemetry, '{}'::jsonb) || $8::jsonb ELSE telemetry END,
         started_at = CASE WHEN $9::boolean THEN COALESCE(started_at, NOW()) ELSE started_at END,
         completed_at = CASE WHEN $10::boolean THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE id = $11
     RETURNING ${JOB_COLUMNS}`,
    [
      status ?? null,
      progressPct ?? null,
      stageLabel ?? null,
      attempts ?? null,
      errorMessage !== undefined,
      errorMessage ?? null,
      telemetry !== undefined,
      JSON.stringify(telemetry || {}),
      Boolean(started),
      Boolean(completed),
      jobId,
    ],
  );
  return result.rows[0] || null;
}

export async function findJobInWorkspace(jobId, workspaceId) {
  const result = await query(
    `SELECT ${JOB_COLUMNS}
     FROM processing_jobs
     WHERE id = $1 AND workspace_id = $2`,
    [jobId, workspaceId],
  );
  return result.rows[0] || null;
}

export async function findJobById(jobId) {
  const result = await query(`SELECT ${JOB_COLUMNS} FROM processing_jobs WHERE id = $1`, [jobId]);
  return result.rows[0] || null;
}

export async function listJobsForMeeting(meetingId, workspaceId) {
  const result = await query(
    `SELECT ${JOB_COLUMNS}
     FROM processing_jobs
     WHERE meeting_id = $1 AND workspace_id = $2
     ORDER BY created_at DESC
     LIMIT 25`,
    [meetingId, workspaceId],
  );
  return result.rows;
}

export async function listWorkspaceJobs(workspaceId, limit = 50) {
  const result = await query(
    `SELECT j.id, j.workspace_id, j.meeting_id, j.job_type, j.status, j.progress_pct,
            j.stage_label, j.attempts, j.error_message, j.telemetry, j.started_at, j.completed_at, j.created_at,
            m.title AS meeting_title
     FROM processing_jobs j
     LEFT JOIN meetings m ON m.id = j.meeting_id
     WHERE j.workspace_id = $1
     ORDER BY j.created_at DESC
     LIMIT $2`,
    [workspaceId, limit],
  );
  return result.rows;
}

export async function cancelJob(jobId, workspaceId) {
  const result = await query(
    `UPDATE processing_jobs
     SET status = 'cancelled',
         stage_label = 'Cancellation requested',
         completed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2 AND status IN ('queued', 'active', 'processing', 'paused')
     RETURNING ${JOB_COLUMNS}`,
    [jobId, workspaceId],
  );
  return result.rows[0] || null;
}

export async function recoverStalledJobs() {
  await query(
    `UPDATE processing_jobs
     SET status = 'failed',
         stage_label = 'Interrupted by restart',
         error_message = 'Processing stopped because the worker restarted. Retry the job.',
         completed_at = NOW(),
         updated_at = NOW()
     WHERE status IN ('queued', 'active', 'processing')`,
  );
}
