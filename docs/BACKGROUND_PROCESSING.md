# MeetMind 2.0 — Local Asynchronous Processing Architecture

## PostgreSQL-Backed Local Runner

MeetMind runs background jobs (`transcription`, `diarization`, `indexing`, `summarization`, `evaluation`) directly inside Node.js/Express using PostgreSQL (`processing_jobs` + `summarization_checkpoints`) — **requiring no Redis, BullMQ, Celery, Docker, or external message brokers**.

- **Authoritative State**: PostgreSQL (`processing_jobs`) persists job UUID, meeting/workspace IDs, `job_type`, `status` (`queued`, `processing`, `paused`, `completed`, `failed`, `cancelled`), `stage_label`, `progress_pct`, `telemetry` (JSONB), `attempts`, `error_message`, and timestamps.
- **Separated Concurrency Limits (`backend/queues/processingQueue.js`)**:
  - `TRANSCRIPTION_CONCURRENCY=1` caps heavy ASR/diarization jobs to 1 at a time so CPU/RAM remains bounded on 8 GB local machines.
  - `SUMMARIZATION_CONCURRENCY=1` prevents concurrent long-meeting Map-Reduce jobs from competing inside the same 8,000 TPM Groq rate-limit window.
  - `JOB_CONCURRENCY=2` bounds overall concurrent background jobs (summarization, indexing).
- **Decoupled Pipeline Stages**:
  1. `transcription`: Streams real-time progress from FastAPI `POST /ai/transcribe/stream` -> commits transcript + segments -> marks meeting `'transcribed'` & job `completed`.
  2. `diarization` *(optional)*: Identifies & aligns speaker turns (`identifying_speakers` -> `aligning_speakers`) without holding up or risking the saved transcript; emits explicit `failed`/`unavailable` states if clustering cannot run.
  3. `summarization`: Streams NDJSON progress from FastAPI `POST /ai/summarize/stream` using single-shot (`<= 3,500` tokens) or checkpointed Map-Reduce (`summarization_checkpoints`) -> commits versioned summary & `suggested` action items (`pending_review`).
  4. `indexing`: Runs ChromaDB semantic embedding updates independently after transcription/diarization (`index_error` isolated on failure).
- **Retries, Recovery & Cooperative Cancellation**: Transient failures retry with exponential backoff (`JOB_MAX_ATTEMPTS=3`). Cancelling an active transcription or summarization aborts the backend HTTP stream (`AbortController`), signaling FastAPI (`cancel_event`) to stop cooperatively while preserving completed chunk checkpoints in `summarization_checkpoints` so resuming reuses prior chunks instead of restarting from chunk 1.

## Centralized Groq Rate-Limit & Quota Manager (`ai-service/app/services/groq_manager.py`)

- **Rolling 60s Token & Request Budgeting**: Enforces `GROQ_TPM_LIMIT` (`8000` default for `openai/gpt-oss-120b` on-demand free tier) × `GROQ_TOKEN_SAFETY_RATIO` (`0.85` = `6800` safe budget) + `GROQ_RPM_LIMIT` (`30`) before dispatching each request.
- **Priority Queue**: Interactive Assistant requests (`priority=1`) and short single-shot summaries (`priority=2`) preempt background Map-Reduce chunk batches (`priority=3`).
- **429 Recovery & `paused` State**: Parses exact provider cooldown strings (`Please try again in 3.0375s`) and `retry-after` headers, pauses shared workers with bounded jitter, and classifies daily quota exhaustion (`TPD`/`tokens per day`) into job status `paused` (`code="daily_quota_exhausted"`) rather than discarding chunk checkpoints.

## Real-Time Server-Sent Events (`backend/services/jobEvents.js`)

- `GET /api/jobs/:jobId/events` and `GET /api/meetings/:id/events` emit real-time telemetry (`engine`, `model`, `device`, `computeType`, `audioDurationSeconds`, `processedSeconds`, `totalSeconds`, `elapsedSeconds`, `etaSeconds`, `totalChunks`, `completedChunks`, `cachedChunks`, `retryAfterSeconds`, `estimatedAvailableTokens`, partial `segment`, `stage`, `progress`), plus snapshot telemetry recovery on reconnect/navigation and `20s` heartbeats.
- The React client connects via authenticated `fetch()` `ReadableStream` (`Authorization: Bearer <JWT>`, `x-workspace-id` header — no JWT tokens in query strings).
