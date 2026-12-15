# MeetMind 2.0 — Background Processing, Redis & BullMQ Architecture

## Hybrid Durable Execution Model

- **Authoritative State**: PostgreSQL (`processing_jobs` table) records job identity, meeting/workspace ownership, `job_type`, `status` (`queued`, `processing`, `completed`, `failed`, `cancelled`), `current_stage`, `progress`, `retry_count`, `attempts`, `error_message`, and timestamps.
- **Queue Transport**: Redis + BullMQ (`backend/queues/processingQueue.js`, `backend/workers/processingWorker.js`) across two configurable queues:
  - `meetmind-media`: CPU/GPU-heavy transcription & diarization (`TRANSCRIPTION_WORKER_CONCURRENCY`, default `1`)
  - `meetmind-ai`: Summarization & RAG indexing (`AI_WORKER_CONCURRENCY`, default `1`)
- **Local Development Mode**: Setting `JOB_QUEUE_MODE=inline` in `backend/.env` lets developers run asynchronous background execution without Redis; `JOB_QUEUE_MODE=bullmq` enforces Redis durability (returning `503` cleanly when Redis is unreachable).
- **Idempotency & Safe Retries**: `idempotency_key` deduplicates concurrent enqueues per `(meeting_id, job_type)`; failed jobs retry with exponential backoff (`JOB_MAX_ATTEMPTS=3`). Interrupted `processing` jobs are recovered cleanly on server startup (`recoverStalledJobs`).
- **Cooperative Cancellation**: `POST /api/jobs/:jobId/cancel` marks `cancel_requested_at = NOW()` and transitions queued/cooperative stages cleanly without claiming instant interruption of mid-flight native C++/PyTorch inference.

## Real-Time Server-Sent Events (`backend/services/jobEvents.js`)

- Authenticated endpoints `GET /api/jobs/:jobId/events` and `GET /api/meetings/:id/events` stream live stage & percentage events plus `15s` heartbeats.
- The React frontend uses `fetch()` (`ReadableStream`) with `Authorization: Bearer <JWT>` and `x-workspace-id` headers (avoiding JWT exposure in query strings) and automatically recovers job state upon navigation or transient reconnection.

## Docker Compose (Windows / Linux / macOS)

```powershell
docker compose up -d redis postgres
```
`docker-compose.yml` provisions `redis:7-alpine` with `--appendonly yes` persistence and healthchecks.
