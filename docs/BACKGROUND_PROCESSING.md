# MeetMind 2.0 — Local Asynchronous Processing Architecture

## PostgreSQL-Backed Local Runner

MeetMind runs background jobs (`transcription`, `diarization`, `indexing`, `summarization`) directly inside Node.js/Express using PostgreSQL (`processing_jobs`) — **requiring no Redis, BullMQ, Celery, Docker, or external message brokers**.

- **Authoritative State**: PostgreSQL (`processing_jobs`) persists job UUID, meeting/workspace IDs, `job_type`, `status` (`queued`, `processing`, `completed`, `failed`, `cancelled`), `stage_label`, `progress_pct`, `attempts`, `error_message`, and timestamps.
- **Separated Concurrency Limits (`backend/queues/processingQueue.js`)**:
  - `TRANSCRIPTION_CONCURRENCY=1` caps heavy ASR/diarization jobs to 1 at a time so CPU/RAM remains bounded on 8 GB local machines.
  - `JOB_CONCURRENCY=2` bounds overall concurrent lightweight background jobs (summarization, indexing).
- **Decoupled Pipeline Stages**:
  1. `transcription`: Streams real-time progress from FastAPI `POST /ai/transcribe/stream` -> commits transcript + segments -> marks meeting `'transcribed'` & job `completed`.
  2. `diarization` *(optional)*: Identifies & aligns speaker turns (`identifying_speakers` -> `aligning_speakers`) without holding up or risking the saved transcript.
  3. `indexing`: Runs ChromaDB semantic embedding updates independently after transcription/diarization (`index_error` isolated on failure).
- **Retries, Recovery & Cooperative Cancellation**: Transient failures retry with exponential backoff (`JOB_MAX_ATTEMPTS=3`). Cancelling an active transcription aborts the backend HTTP stream (`AbortController`), signaling FastAPI (`cancel_event`) to stop iterating remaining Whisper segments cooperatively.

## Real-Time Server-Sent Events (`backend/services/jobEvents.js`)

- `GET /api/jobs/:jobId/events` and `GET /api/meetings/:id/events` emit real-time telemetry (`engine`, `model`, `device`, `computeType`, `audioDurationSeconds`, `processedSeconds`, `totalSeconds`, `elapsedSeconds`, `etaSeconds`, `indeterminate`, partial `segment`, `stage`, `progress`), plus snapshot telemetry recovery on reconnect/navigation and `20s` heartbeats.
- The React client connects via authenticated `fetch()` `ReadableStream` (`Authorization: Bearer <JWT>`, `x-workspace-id` header — no JWT tokens in query strings).
