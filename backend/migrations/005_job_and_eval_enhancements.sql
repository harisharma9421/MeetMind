-- Migration 005: Job processing status normalization and Evaluation Run telemetry fields

ALTER TABLE processing_jobs DROP CONSTRAINT IF EXISTS processing_jobs_status_check;
ALTER TABLE processing_jobs
  ADD CONSTRAINT processing_jobs_status_check
  CHECK (status IN ('queued', 'active', 'processing', 'completed', 'failed', 'cancelled'));

ALTER TABLE processing_jobs DROP CONSTRAINT IF EXISTS processing_jobs_job_type_check;
ALTER TABLE processing_jobs
  ADD CONSTRAINT processing_jobs_job_type_check
  CHECK (
    job_type IN (
      'media_validation',
      'transcription',
      'diarization',
      'transcript_processing',
      'summarization',
      'indexing',
      'report',
      'dataset_preprocessing',
      'evaluation'
    )
  );

ALTER TABLE evaluation_runs
  ADD COLUMN IF NOT EXISTS dataset_revision VARCHAR(120) NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS evaluation_type VARCHAR(60) NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS sample_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hardware_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS error_message TEXT;
