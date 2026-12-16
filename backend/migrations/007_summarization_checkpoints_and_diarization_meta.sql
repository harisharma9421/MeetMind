-- Migration 007: Resumable Summarization Checkpoints, Paused Job State & Per-Meeting Diarization Metadata

-- 1. Allow 'paused' status on processing_jobs (e.g. daily API quota exhaustion with manual resume)
ALTER TABLE processing_jobs DROP CONSTRAINT IF EXISTS processing_jobs_status_check;
ALTER TABLE processing_jobs
  ADD CONSTRAINT processing_jobs_status_check
  CHECK (status IN ('queued', 'active', 'processing', 'paused', 'completed', 'failed', 'cancelled'));

ALTER TABLE processing_jobs
  ADD COLUMN IF NOT EXISTS telemetry JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Store per-meeting diarization configuration and explicit diarization status/errors
ALTER TABLE meetings
  ADD COLUMN IF NOT EXISTS diarization_mode VARCHAR(24) NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS expected_speakers INTEGER,
  ADD COLUMN IF NOT EXISTS min_speakers INTEGER,
  ADD COLUMN IF NOT EXISTS max_speakers INTEGER,
  ADD COLUMN IF NOT EXISTS diarization_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS diarization_error TEXT,
  ADD COLUMN IF NOT EXISTS speaker_count_raw INTEGER NOT NULL DEFAULT 0;

-- 3. Persistent, workspace-scoped chunk checkpoints for resumable long-meeting summarization
CREATE TABLE IF NOT EXISTS summarization_checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  job_id UUID REFERENCES processing_jobs(id) ON DELETE SET NULL,
  chunk_id VARCHAR(64) NOT NULL,
  chunk_index INTEGER NOT NULL,
  start_ms INTEGER,
  end_ms INTEGER,
  transcript_hash VARCHAR(64) NOT NULL,
  chunk_hash VARCHAR(64) NOT NULL,
  model_name VARCHAR(120) NOT NULL,
  prompt_version VARCHAR(32) NOT NULL DEFAULT 'v2',
  schema_version VARCHAR(32) NOT NULL DEFAULT 'v1',
  config_hash VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'failed')),
  result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  duration_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  error_message TEXT,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_summary_checkpoints_cache_key
  ON summarization_checkpoints (meeting_id, transcript_hash, chunk_hash, config_hash);

CREATE INDEX IF NOT EXISTS idx_summary_checkpoints_meeting_job
  ON summarization_checkpoints (meeting_id, job_id, chunk_index);
