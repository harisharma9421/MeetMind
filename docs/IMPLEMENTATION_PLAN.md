# MeetMind 2.0 — Prioritized Implementation Plan

This plan sequences MeetMind's evolution from a single-user coursework prototype into a production-grade AI meeting intelligence platform without breaking existing functionality.

---

## Pre-Implementation Prerequisites (Before Phase 1 Execution)

1. **Initialize Git Checkpoint:** Initialize Git (`.git`), verify `.gitignore` excludes `.env`, `node_modules/`, `.venv/`, `uploads/`, `chroma_data/`, `temp/`, and large datasets, and commit the baseline + Phase 0 docs (`main` + working branch `feat/meetmind-2.0`).
2. **Repair Local Dev Environment (with user approval where installs/services are needed):**
   - Install `frontend` and `backend` npm dependencies.
   - Recreate `ai-service/.venv` using an available compatible Python and install `requirements.txt`.
   - Start PostgreSQL and verify `npm run db:init` + `npm run seed` against a non-destructive schema.
   - Ensure FFmpeg is available on `PATH`.
   - Clean up stale `GEMINI_*` keys in `ai-service/.env` and remove unused `GROQ_API_KEY` from `backend/.env`.

---

## Prioritized Phase Roadmap

### Priority 0 — Foundation & Stabilization (Phase 0 + Env Repair)
- **Deliverables:** Complete `docs/` suite (9 docs), fix Gemini->Groq text inconsistencies, baseline health verification, Git checkpoint.
- **Exit Criteria:** All 3 services boot locally (`frontend`, `backend`, `ai-service`) and existing end-to-end flow passes manually.

### Priority 1 — Database Migrations & Multi-Workspace Core (Phase 10 Foundation + Phase 7)
*Why early?* Almost every 2.0 feature (jobs, diarized segments, structured intelligence, RBAC, analytics, evals) depends on normalized, version-migrated PostgreSQL tables.
- **Deliverables:**
  - Versioned SQL migration runner (`backend/migrations/` + `schema_migrations` table).
  - Non-destructive migrations for: `workspaces`, `workspace_members`, `teams`, `projects`, `recordings`, `speakers`, `transcript_segments`, `decisions`, `risks`, `comments`, `notifications`, `processing_jobs`, `audit_logs`, `evaluation_runs`, `evaluation_metrics`.
  - Safe backfill migration: create a personal default workspace for every existing user and attach their existing meetings and conversations.
  - Workspace RBAC middleware (`Owner`, `Admin`, `Member`, `Viewer`) and permissions matrix enforcement in models/controllers.

### Priority 2 — Design System & Frontend Modularization via Google Stitch MCP (Phase 1)
- **Deliverables:**
  - Discover/generate Stitch design system & 19 screen references using Stitch MCP.
  - Refactor monolithic `frontend/src/App.jsx` into modular `src/components/`, `src/layouts/`, `src/hooks/`, `src/pages/`, `src/context/` using Tailwind CSS + accessible design tokens.
  - Implement reusable UI primitives (Button, Card, Table, Skeleton, EmptyState, ErrorState, Toast, ConfirmModal, Accessible Form Controls).
  - Keep all existing routes functional while adding shells/routes for new 2.0 screens wired incrementally as backend APIs land.

### Priority 3 — Reliable Async Processing & SSE Progress (Phase 4)
- **Deliverables:**
  - Redis + BullMQ queues (`transcription`, `diarization`, `summarization`, `indexing`, `reports`, `evaluation`) with retries, exponential backoff, idempotency keys, cancellation, and `processing_jobs` persistence.
  - Server-Sent Events (`/api/jobs/stream` or `/api/meetings/:id/events`) replacing naive 4-second polling.
  - Worker health monitoring exposed via `/api/system/status` and System Health dashboard.

### Priority 4 — Dataset Pipeline & Baseline Evaluation Harness (Phase 2 + Phase 9 Prep)
- **Deliverables:**
  - Reproducible dataset management pipeline (`ai-service/datasets/` or `evaluation/`) starting with small representative subsets (AMI, QMSum, DialogSum, SAMSum, FLEURS, Common Voice).
  - Note: Requires Kaggle credentials/MCP or official Hugging Face/university mirrors; large downloads require explicit user approval.
  - Automated metric evaluators (WER, CER, DER, ROUGE, BERTScore, Task P/R/F1, Retrieval Recall@K/MRR, Faithfulness/Citation accuracy).

### Priority 5 — Advanced Whisper Transcription & Diarization (Phase 3)
- **Deliverables:**
  - Browser MediaRecorder audio capture + chunked/validated uploads (MIME + magic-byte validation).
  - FFmpeg preprocessing (16kHz mono PCM normalization, duration/codec probing).
  - Whisper `return_timestamps=True` -> persisted `transcript_segments` with start/end ms, language detection, SRT/VTT export.
  - Speaker diarization (`pyannote.audio` or CPU-compatible fallback like `resemblyzer`/`speechbrain`/VAD clustering benchmarked in Phase 3) + editable speaker labels.
  - Synchronized audio/video player + transcript segment editor + search.
  - Validated live transcription enhancement after batch pipeline passes tests.

### Priority 6 — AI Meeting Intelligence & Prompt Versioning (Phase 5)
- **Deliverables:**
  - Pydantic structured schemas with LangChain `with_structured_output` (or validated JSON repair fallback) for: executive summary, detailed summary, topics, chapters, decisions, action items, risks, blockers, open questions, commitments, follow-ups, agenda coverage.
  - Mandatory evidence linking (`segmentIds`, timestamps, verbatim quotes); strict anti-hallucination & prompt-injection guardrails.
  - Versioned prompt registry + AI output version history + review/approve/regenerate workflow.

### Priority 7 — Advanced Hybrid RAG & Workspace Isolation (Phase 6)
- **Deliverables:**
  - Speaker-aware & timestamp-aware chunking stored with `workspace_id`, `project_id`, `meeting_id`, `speaker`, `start_ms`, `end_ms`, `embedding_version`.
  - Hybrid retrieval: PostgreSQL `tsvector` full-text search + ChromaDB dense vector search + Reciprocal Rank Fusion (RRF) + cross-encoder/LLM reranking.
  - Mandatory pre-retrieval workspace/meeting authorization filtering.
  - Insufficient-evidence guardrails, timestamp deep-link citations, full workspace index rebuild.

### Priority 8 — Intelligent Task Management & Collaboration (Phase 7 UI + Phase 8)
- **Deliverables:**
  - List, Kanban (drag/drop or accessible move), and Calendar views for action items.
  - Task dependencies, comments, activity history, reminders, AI-approval gate before assignment/notifications, CSV export, and evidence links back to transcript timestamps.
  - Pre-meeting briefing generator combining prior meeting summaries, unresolved decisions, and pending tasks.
  - Meeting sharing, comments, in-app notifications, and audit log viewer.

### Priority 9 — Analytics, Evaluation Dashboard & Security Hardening (Phase 9 + Phase 11)
- **Deliverables:**
  - Database-backed Meeting Analytics page (duration, frequency, speaker participation, task completion, overdue tasks, recurring topics, job latency).
  - Real AI Evaluation Dashboard displaying measured benchmark runs stored in PostgreSQL.
  - Security & privacy hardening: refresh tokens / short-lived access JWTs, rate limiting, `helmet`, strict CORS, UUID validation, signed/protected media access, recording consent logs, retention/deletion cascade (including ChromaDB vectors and files), external LLM disclosure.

### Priority 10 — Comprehensive Testing, Docker & CI/CD (Phase 12 + Phase 13)
- **Deliverables:**
  - Automated test suites: Vitest/RTL (frontend), Node test/Supertest (backend + RBAC isolation + migration tests), Pytest (AI service + eval metrics), Playwright (E2E critical workflow).
  - Multi-stage Dockerfiles + `docker-compose.yml` (Postgres, Redis, Backend, AI Service, Frontend/Nginx) + GitHub Actions CI + backup/restore runbook.
  - Final E2E verification walkthrough and updated `README.md`.

---

## Approval Gate

Before beginning **Phase 1 (Stitch MCP)** and **Environment Repair / Git Init**, user confirmation is requested on:
1. Initializing a local Git repository and creating a baseline checkpoint commit.
2. Installing npm dependencies (`frontend`, `backend`), recreating `ai-service/.venv`, starting PostgreSQL, and installing FFmpeg/Redis (via Docker or local binaries).
3. Proceeding systematically from Phase 1 onward per this prioritized plan.
