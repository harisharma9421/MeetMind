# MeetMind 2.0 — API Documentation

Base URL (Express API): `http://localhost:5000/api`  
AI Service Internal URL (FastAPI): `http://127.0.0.1:8000` (requires `x-internal-key` on `/ai/*`)  
Authentication: `Authorization: Bearer <JWT>` and optional `x-workspace-id: <UUID>`

---

## 1. Auth & System Health
- `POST /api/auth/register` — `{ name, email, password }` -> `201 { token, user, workspaceId }`
- `POST /api/auth/login` — `{ email, password }` -> `200 { token, user, workspaces }`
- `GET /api/auth/profile` — `200 { user }`
- `GET /api/health` — Public Express + PostgreSQL liveness
- `GET /api/system/status` — JWT-protected readiness for PostgreSQL, FastAPI, `mediaDecoder` (PyAV/NumPy/SciPy, supported formats, `systemFfmpegRequired: false`), `whisper`, `diarization`, `groqConfigured`, `asyncRunner`, `workers`

## 2. Workspaces, Members & Collaboration
- `GET /api/workspaces`, `POST /api/workspaces`, `GET /api/workspaces/:id/members`, `POST /api/workspaces/:id/invitations`
- `GET /api/projects`, `POST /api/projects`, `GET /api/notifications`, `POST /api/notifications/read-all`, `GET /api/audit-logs`

## 3. Meetings, Segments, Speakers & Subtitles (`/api/meetings`)
- `POST /api/meetings` — Create meeting (requires `consentAcknowledged: true`)
- `GET /api/meetings?search=&projectId=&status=` — Workspace-scoped meeting list
- `GET /api/meetings/:id` — Returns `{ meeting, participants, transcript, summary, actionItems, speakers, segments, speakerParticipation, jobs }`
- `PUT /api/meetings/:id`, `DELETE /api/meetings/:id`
- `POST /api/meetings/:id/upload` — Multipart upload (`.wav`, `.mp3`, `.mp4`, `.m4a`, `.webm`, `.ogg`, `.flac`, `.aac`, magic-byte verified; files `> 100 MB` up to `MAX_RAW_UPLOAD_MB` / `1024 MB` are automatically compressed losslessly to FLAC via `/ai/compress` with zero speech data loss before storage)
- `POST /api/meetings/:id/transcribe` — `{ qualityMode?: 'fast'|'balanced'|'high_accuracy', model?, language?, engine?, diarize?, speakerMode?: 'auto'|'single'|'exact'|'range'|'multi', expectedSpeakers?, minSpeakers?, maxSpeakers?, wordTimestamps? }` -> `202` queued/streaming job
- `POST /api/meetings/:id/diarize` — `{ speakerMode?: 'auto'|'single'|'exact'|'range'|'multi', expectedSpeakers?, minSpeakers?, maxSpeakers? }` -> `202` independent speaker diarization / retry job without re-running Whisper
- `POST /api/meetings/:id/speakers/merge` — `{ targetSpeakerId, sourceSpeakerIds }` -> merges speakers across segments, transcript & RAG index
- `GET /api/meetings/:id/action-items/suggestions` — List unapproved AI suggestions & drafts for meeting
- `POST /api/meetings/:id/action-items/drafts` — Idempotently convert AI suggestions to editable drafts without publishing to Kanban
- `POST /api/meetings/:id/summarize` — `202` queued/inline job
- `POST /api/meetings/:id/reindex` — Rebuild ChromaDB index for meeting
- `GET /api/meetings/:id/media` — Authenticated media streaming (`Accept-Ranges: bytes`)
- `GET /api/meetings/:id/segments` — Timestamped segments, speakers & participation breakdown
- `PUT /api/meetings/:id/segments/:segmentId` — Edit segment text or speaker assignment & resync transcript/index
- `PUT /api/meetings/:id/speakers/:speakerId` — Rename speaker (`{ displayName }`) & resync transcript/index
- `GET /api/meetings/:id/transcript/export?format=srt|vtt|txt|json` — Authenticated UTF-8 export (`?speakers=false` optional)
- `GET /api/meetings/:id/report/pdf` — Download structured PDF meeting report
- `GET /api/meetings/:id/events` — Authenticated Server-Sent Events stream for active/recent meeting jobs

## 4. Background Jobs (`/api/jobs`)
- `GET /api/jobs` — List workspace processing jobs
- `GET /api/jobs/:jobId` — Job detail & timestamps
- `GET /api/jobs/:jobId/events` — Authenticated SSE job progress stream
- `POST /api/jobs/:jobId/cancel` — Cooperative cancellation (`Member+`)
- `POST /api/jobs/:jobId/retry` — Re-queue failed/cancelled job (`Member+`)
- `POST /api/jobs/:jobId/resume` — Resume paused (`paused` / quota-paused) job using saved PostgreSQL chunk checkpoints (`Member+`)

## 5. Action Items, Draft Approval, Kanban & Assistant (`/api/action-items`, `/api/assistant`)
- `GET /api/action-items` — Returns strictly `approval_status = 'approved'` tasks (`?status=backlog|doing|review|done&priority=&assignee=&meetingId=&due=overdue|today|upcoming|unscheduled&search=`)
- `POST /api/action-items/approve` — Transactional approval & Backlog publication (`{ meetingId?, items }`)
- `PATCH /api/action-items/:id/move` — Persist Kanban column (`backlog|doing|review|done`), `position`, and `completed_at`
- `PUT /api/action-items/:id/draft`, `DELETE /api/action-items/:id/draft` — Edit or discard unapproved drafts cleanly
- `POST /api/action-items`, `PUT /api/action-items/:id`, `DELETE /api/action-items/:id`, `GET /api/action-items/export`
- `GET /api/assistant/conversations`, `GET /api/assistant/conversations/:id`, `POST /api/assistant/chat`

## 6. Evaluations & Datasets (`/api/evaluations`, `/api/datasets`)
- `GET /api/evaluations/runs` — List recorded evaluation runs & metrics in workspace
- `POST /api/evaluations/runs` — Run benchmark suite (`Admin`/`Owner` only): `{ suite, datasetKey, maxSamples, useGroq?, modelName?, language? }`
- `GET /api/evaluations/runs/:id` — Single run details
- `GET /api/evaluations/runs/:id/export?format=json|csv` — Download benchmark report
- `GET /api/datasets` — Inspect catalogued datasets, download manifests, SHA-256 checksums, and subset stats

## 7. FastAPI Internal Endpoints (`127.0.0.1:8000`)
- `GET /health` — Media decoder, Faster-Whisper/Transformers `modelState`, hardware telemetry, WeSpeaker/Pyannote Diarization, Groq rate-limit/usage `groq` snapshot & DB status
- `POST /ai/transcribe` — Decodes via PyAV/SciPy + Faster-Whisper/Transformers + optional diarization
- `POST /ai/transcribe/stream` — Streaming NDJSON (`type: progress|result|cancelled|error|heartbeat`) emitting per-segment progress, ETA, and partial segments
- `POST /ai/compress` — Losslessly compresses media exceeding `target_max_mb` (default `100 MB`) to FLAC (`lossless_flac_native` or `16 kHz` mono `lossless_flac_16k_mono` fallback) without dropping speech data; streams temp uploads and returns FLAC binary + compression metadata headers
- `POST /ai/diarize` — Standalone diarization endpoint (`auto`, `single`, `exact`, `range`)
- `POST /ai/summarize` — Token-aware single-shot or checkpointed Map-Reduce Groq/LangChain structured intelligence (`200`), or `503`/`429` (`code="daily_quota_exhausted"` on TPD limit)
- `POST /ai/summarize/stream` — Streaming NDJSON (`progress`, `paused`, `cancelled`, `result`, `error`, `heartbeat`) reporting chunk completion, cached checkpoint hits, and Groq capacity countdowns
- `POST /ai/index`, `DELETE /ai/index`, `POST /ai/assistant/chat`
- `POST /ai/evaluate` — Executes `evaluation/scripts/run_benchmarks.py` suites & persists metrics
