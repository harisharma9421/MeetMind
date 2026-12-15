# MeetMind 2.0 — Repository Audit (`Phase 0`)

**Audit Date:** 2026-12-15  
**Workspace:** `f:\Gen-Ai Project\Gen-Ai Project`  
**Version Control:** Not currently a Git repository (no `.git` directory present). `.gitignore` exists at root.

---

## 1. Executive Summary

MeetMind is a working coursework-grade 3-tier AI meeting intelligence application consisting of:
1. **Frontend (`frontend/`)**: React 18 + Vite 6 + Tailwind CSS v4 + React Router v7 + Axios + Recharts + Lucide icons. Currently implemented as a monolithic single-file SPA (`frontend/src/App.jsx`, 179 compact lines) with custom CSS in `frontend/src/styles.css`.
2. **Backend (`backend/`)**: Node.js (ESM) + Express 4 + PostgreSQL (`pg`) + JWT (`jsonwebtoken`) + `bcryptjs` + `multer` + `pdfkit`. Handles auth, meeting CRUD, file uploads, fire-and-forget async transcription/summarization orchestration, action items, assistant chat persistence, PDF/CSV exports, and dashboard metrics.
3. **AI Service (`ai-service/`)**: Python + FastAPI + Hugging Face `transformers` Whisper (`openai/whisper-base`, CPU) + Groq (`langchain-groq`, default `openai/gpt-oss-120b`) + local Hugging Face embeddings (`sentence-transformers/all-MiniLM-L6-v2`) + ChromaDB (`meetmind_transcripts_hf`).
4. **Database (`database/`)**: PostgreSQL schema (`database/schema.sql`) with 7 tables (`users`, `meetings`, `participants`, `transcripts`, `summaries`, `action_items`, `conversations`, `chat_history` — actually 8 tables) and `database/sample_meeting.txt`.

While the core single-user meeting workflow is cleanly structured and mostly implemented in code, **the local runtime environment is currently not ready to run**, there is **zero automated test coverage** (except a `__main__` smoke check in `date_resolver.py`), and major enterprise capabilities required for MeetMind 2.0 (multi-workspace RBAC, speaker diarization, BullMQ/Redis durable queues, SSE/WebSocket progress, evidence-linked summaries, hybrid RAG + reranking, evaluation benchmarks, Docker/CI) are absent.

---

## 2. Environment & Baseline Execution Results

Inspected and tested in the current workspace environment:

| Component / Tool | Observed Status | Details & Findings |
| --- | --- | --- |
| **Node.js / npm** | Installed | Node `v22.14.0`, npm `11.5.2`. |
| **Frontend deps (`frontend/node_modules`)** | **Missing** | `npm run build` failed: `'vite' is not recognized`. Needs `npm install`. |
| **Backend deps (`backend/node_modules`)** | **Missing** | `node --check` passed on `server.js` and all `backend/**/*.js` files (syntax valid), but runtime dependencies (`express`, `pg`, etc.) are not installed. |
| **Python (Global)** | Installed (`3.13.7`) | Has `transformers 4.57.6`, `torch 2.11.0`, `sentence-transformers 5.5.1`, `groq 1.2.0`, `psycopg2-binary 2.9.12`, `openai-whisper`, `pytest 8.3.3`, `redis 8.0.0`, `rank-bm25`. **Missing** `langchain_core`, `langchain_groq`, `langchain_huggingface`, `langchain_chroma`, `chromadb`. |
| **AI Service venv (`ai-service/.venv`)** | **Broken / Stale** | `ai-service/.venv/pyvenv.cfg` points to `C:\Users\hp\AppData\Local\Programs\Python\Python312\python.exe` from an earlier machine/path (`D:\Gen-Ai Project\ai-service\.venv`). Running `.venv\Scripts\python.exe` fails with `No Python at ...`. |
| **AI Service import check** | **Failed** | `python -m app.main` raises `ModuleNotFoundError: No module named 'langchain_core'` under global Python 3.13.7. |
| **`date_resolver.py` check** | **Passed** | `python -m app.services.date_resolver` passed all 7 built-in assertions. |
| **PostgreSQL** | Installed, **Not Running / Unreachable** | `psql.exe` found (`PostgreSQL 18`), `pg_isready` returned `:5432 - no response`. |
| **FFmpeg** | **Missing from `PATH`** | `where.exe ffmpeg` returned nothing. Audio/video transcription (`whisper_service.py`) and `/api/system/status` FFmpeg check will fail/report unavailable until installed. |
| **Redis** | **Missing locally** | `where.exe redis-server` returned nothing (required if introducing BullMQ in Phase 4, or via Docker). |
| **Docker** | Installed | `docker.exe` found (Docker Desktop). |
| **Git** | Installed, **Not initialized** | `git.exe` installed, but workspace has no `.git` directory. |
| **MCP Servers** | Partial | **Google Stitch MCP** is connected and operational (`list_projects` succeeded). **Kaggle MCP is NOT connected** in the current MCP server configuration (connected servers: `colab-mcp`, `context7`, `gsd`, `huggingface`, `playwright`, `stitch`). |

---

## 3. Verified LLM Provider & Gemini/Groq Discrepancies

**Actual Implemented LLM Provider:** **Groq** via `langchain-groq` (`ChatGroq`), configured in `ai-service/app/config.py` (`GROQ_API_KEY`, default `GROQ_MODEL=openai/gpt-oss-120b`), `ai-service/app/services/llm_service.py`, and `ai-service/app/agents/meeting_agent.py`. Embeddings are **not** Gemini or Groq — they run locally via `HuggingFaceEmbeddings` (`sentence-transformers/all-MiniLM-L6-v2`).

**Inconsistencies Identified:**
1. `README.md` line 141 stated `"LangChain manages prompts, Gemini calls..."` -> **Corrected in Phase 0** to Groq.
2. `ai-service/app/agents/meeting_agent.py` line 124 raised `"Check the Gemini configuration and try again."` -> **Corrected in Phase 0** to Groq.
3. `ai-service/.env` still contains stale unused variables `GEMINI_MODEL` and `GEMINI_EMBEDDING_MODEL` alongside `GROQ_API_KEY`, while omitting `GROQ_MODEL` and `HUGGINGFACE_EMBEDDING_MODEL` (currently falling back to defaults in `config.py`).
4. `backend/.env` contains `GROQ_API_KEY`, even though the Express backend never calls Groq directly and should not hold LLM provider keys.

---

## 4. Component-by-Component Implementation Audit

### 4.1 Frontend (`frontend/`)
- **Working/Implemented (in code):**
  - Auth pages (`Login` & `Register`) with JWT persistence in `localStorage` and `401` auto-logout event (`meetmind:logout`).
  - Sidebar + topbar workspace shell (`App.jsx`), responsive CSS breakpoints (`820px`, `620px`), reduced-motion media query.
  - 7 routes: Dashboard (`/`), Meetings (`/meetings`), Upload (`/upload`), Meeting Detail (`/meeting/:id`), AI Assistant (`/assistant`), Action Items (`/tasks`), Reports (`/reports`), Settings (`/settings`), plus 404.
  - Recharts `AreaChart` on dashboard (`Meeting activity`), CSV/PDF blob downloads, drag-and-drop file upload with Axios progress bar, polling every 4s during `transcribing`/`summarizing`.
- **Technical Debt & Gaps:**
  - Entire UI lives in one minified/single-line-per-component file (`frontend/src/App.jsx`, 179 lines, ~57 KB) and minified CSS (`styles.css`, 13 lines). Hard to maintain, code-review, or test.
  - Tailwind v4 is imported (`@import "tailwindcss";`) and `@tailwindcss/vite` is configured, yet zero Tailwind utility classes are used.
  - `Workspace()` reads `window.location.pathname` directly instead of React Router's `useLocation()`.
  - `Assistant()` uses `useMemo(() => ({ current: null }), [])` instead of `useRef(null)` for `scrollRef`.
  - Uses `window.confirm()` for deletions instead of accessible confirmation modals; no toast notification system; no loading skeletons.
  - Missing MeetMind 2.0 screens: Landing page, workspace onboarding, browser audio recorder, interactive transcript editor with audio sync & speaker labels, Kanban board, Calendar view, deep Analytics, Knowledge Base explorer, AI Evaluation dashboard, Workspace/Team management, Notifications, System Health dashboard.

### 4.2 Backend (`backend/`)
- **Working/Implemented (in code):**
  - Clean MVC-ish separation (`routes/`, `controllers/`, `models/`, `services/`, `middleware/`, `utils/`).
  - Parameterized SQL queries (`pg`) preventing SQL injection.
  - `toCamel` / `mapRows` helper converting snake_case PostgreSQL columns to camelCase JSON.
  - Ownership enforcement (`user_id = $2`) on meetings, transcripts, summaries, action items, conversations, and media streaming.
  - `recoverInterruptedJobs()` on startup resets stuck `transcribing`/`summarizing` meetings to `failed`.
  - PDF report generation (`pdfkit`) and UTF-8 BOM CSV export (`reportService.js`).
- **Technical Debt & Gaps:**
  - **Fire-and-forget async jobs:** `transcribe` and `summarize` call `void runTranscription(locked)` / `void runSummary(locked, req.user.id)` in-process after `res.status(202)`. No job table, no progress %, no retry/backoff, no cancellation, no worker isolation; server restart kills active jobs.
  - **Duplicate action items / destructive regeneration risk:** `saveAnalysis` deletes all `ai_generated = TRUE` tasks for a meeting and inserts new ones, losing user edits/status changes on AI-generated tasks if re-summarized, and lacks idempotency keys.
  - **Single-user data model:** Every query filters strictly by `m.user_id = $1`. No workspaces, teams, projects, roles, invitations, comments, or audit logs.
  - **Missing validation/security hardening:** `updateSummary` uses `cleanText` requiring `min = 1` on `shortSummary`/`detailedSummary` (fine) but no UUID validation middleware on `:id` params (invalid UUIDs bubble as PostgreSQL `22P02` 500 errors instead of 400). No rate limiting, no `helmet`, no refresh tokens, no magic-byte file verification (extension-only in `multer`), no recording retention/consent metadata beyond boolean.
  - **System fonts hardcoded in `reportService.js`:** Looks for Windows `arial.ttf`/`calibri.ttf` or Linux `DejaVuSans.ttf`.
  - **Zero tests.**

### 4.3 AI Service (`ai-service/`)
- **Working/Implemented (in code):**
  - Internal API key guard (`x-internal-key` with `hmac.compare_digest`).
  - Whisper transcription (`openai/whisper-base`, CPU `device=-1`, `chunk_length_s=30`, `stride_length_s=5`), MP4->WAV extraction via FFmpeg.
  - Groq summarization with `_condense_long_transcript` (splits >14k chars into up to 8 chunks of 7k chars), JSON mode + parse retry, grounding checks (`_clean_owner`, `_clean_priority`, `_grounded`), and `resolve_deadline`.
  - ChromaDB vector store (`meetmind_transcripts_hf`, `RecursiveCharacterTextSplitter` 800/120, `all-MiniLM-L6-v2` on CPU) scoped by `user_id` metadata filter.
  - LangChain tool-calling assistant (`get_meeting_summary`, `search_previous_meetings`, `get_pending_tasks`, `get_tasks_by_assignee`, `generate_followup_report`) with 8-message history window and source tracking.
- **Technical Debt & Gaps:**
  - **No timestamps or speaker diarization:** `pipe(..., return_timestamps=False)` discards all segment timestamps; no speaker diarization; no SRT/VTT export; no language detection.
  - **Temp file leak observed:** `ai-service/temp/` still contains a 44.7 MB `.mp4` and 15.9 MB `.wav` from `12/5/2026`, proving crashes/interruptions left orphan media files.
  - **Long transcript truncation:** `_condense_long_transcript` caps at `8 * 7000 = 56,000` chars (`truncated = True`), silently dropping later parts of long meetings.
  - **Fragile prompt injection / output schema:** Uses raw `_parse_json` instead of Pydantic `with_structured_output` or strict schema validation; no evidence citations (segment IDs, timestamps, quotes); no versioned prompts.
  - **Basic RAG:** Fixed 800-char splitting with no speaker/timestamp awareness, no hybrid BM25/PostgreSQL FTS, no reranking, no workspace scoping, synchronous `chroma_data` sqlite singleton (`_vectorstore`) with no rebuild-all endpoint.
  - **Unused `ToolContext` / LLM instantiation per request:** `build_llm()` creates a new `ChatGroq` instance on every call; `MEETING_QUESTION` regex gates retrieval narrowly (misses questions phrased without those exact keywords, e.g., "What did Amit say about PostgreSQL?").
  - **No evaluation framework or dataset pipeline.**

### 4.4 Database (`database/` & Existing Runtime Artifacts)
- **Schema (`database/schema.sql`):** 8 tables (`users`, `meetings`, `participants`, `transcripts`, `summaries`, `action_items`, `conversations`, `chat_history`) with `pgcrypto`, `ON DELETE CASCADE`, and basic indexes.
- **Gaps:** No migration runner (`migrations/`), no `schema_migrations` table, no workspaces/RBAC, no `recordings` metadata, no `transcript_segments` or `speakers`, no `processing_jobs`, no `decisions`/`risks` first-class tables, no `audit_logs`, no `notifications`, no `evaluation_runs`/`evaluation_metrics`, no full-text `tsvector` GIN indexes.
- **Existing local artifacts:** `backend/uploads/65eb1823-9cba-4917-9fa0-a77bc11d3fad.mp4` (44.7 MB) and `ai-service/chroma_data/chroma.sqlite3` (188 KB) exist from prior manual testing.

---

## 5. Blockers, Risks & Resource Requirements

1. **PostgreSQL Service & Database Connection:** PostgreSQL 18 is installed locally, but `:5432` is not currently accepting connections. Must start PostgreSQL service (or use Docker Postgres) and verify credentials in `.env`.
2. **Broken Python Virtualenv & Missing Packages:** `ai-service/.venv` needs to be recreated with the local Python (`3.13.7` or `3.11/3.12`) and `requirements.txt` installed. (Note: `chromadb` / `pyannote.audio` compatibility should be verified on Python 3.13 vs 3.11/3.12).
3. **FFmpeg Missing on PATH:** Must install FFmpeg (e.g., via `winget` or static build) for audio/video preprocessing and Whisper tests.
4. **Redis Not Installed Locally:** Needed in Phase 4 for BullMQ durable queues (can run via Docker Compose or Memurai/WSL2).
5. **Kaggle MCP Not Connected:** Kaggle MCP is absent from available MCP tools. Phase 2 dataset discovery will require either connecting Kaggle MCP / setting `KAGGLE_USERNAME` + `KAGGLE_KEY`, or using Hugging Face MCP + official dataset URLs.
6. **Speaker Diarization (`pyannote.audio`) Gate & CPU Constraints:** `pyannote/speaker-diarization-3.1` on Hugging Face requires accepting model terms + `HF_TOKEN`, and can be heavy on CPU. CPU-compatible alternatives or gated configuration must be benchmarked in Phase 3.
7. **Secrets Hygiene:** Real `GROQ_API_KEY` is currently present in both `backend/.env` and `ai-service/.env` on disk. `.env` files are gitignored, but `backend/.env` should have `GROQ_API_KEY` removed, and `ai-service/.env` should replace `GEMINI_*` keys with `GROQ_MODEL` and `HUGGINGFACE_EMBEDDING_MODEL`.
