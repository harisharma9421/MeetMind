# MeetMind 2.0 — Local Asynchronous Processing Architecture

## PostgreSQL-Backed Local Runner

For streamlined local development and demonstration, MeetMind runs background jobs (`transcription`, `summarization`, `indexing`) directly inside Express using a lightweight PostgreSQL-backed runner — **requiring no Redis, BullMQ, Docker, or external message brokers**.

- **Authoritative State**: PostgreSQL (`processing_jobs` table) records job ID, meeting/workspace ownership, `job_type`, `status` (`queued`, `processing`, `completed`, `failed`, `cancelled`), `stage_label`, `progress_pct`, `attempts`, `error_message`, and timestamps.
- **Bounded Local Concurrency**: `backend/queues/processingQueue.js` drains queued work respecting `JOB_CONCURRENCY` (default `2`) and deduplicates concurrent jobs using PostgreSQL `idempotency_key`.
- **Automatic Retries & Startup Recovery**: Transient job failures retry with exponential backoff up to `JOB_MAX_ATTEMPTS` (default `3`); interrupted jobs are marked safely on startup (`recoverStalledJobs`).
- **Cooperative Cancellation**: `POST /api/jobs/:jobId/cancel` cancels queued jobs immediately and signals active jobs safely without corrupting partial records.

## Real-Time Server-Sent Events (`backend/services/jobEvents.js`)

- Authenticated endpoints `GET /api/jobs/:jobId/events` and `GET /api/meetings/:id/events` emit real-time stage updates, progress percentages, and `15s` heartbeats over an in-process Node `EventEmitter`.
- The React frontend consumes SSE via `fetch()` `ReadableStream` with `Authorization: Bearer <JWT>` and `x-workspace-id` headers, reconnecting automatically on reload.
