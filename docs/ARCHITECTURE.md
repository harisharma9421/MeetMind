# MeetMind 2.0 — System Architecture

## 1. Current Baseline Architecture (MeetMind 1.0)

MeetMind currently operates as a three-service web application with PostgreSQL as the primary relational store and ChromaDB as a local vector index:

```mermaid
flowchart LR
    User["Browser (React + Vite SPA)"] -->|HTTPS / Bearer JWT| API["Express.js API (:5000)"]
    API -->|pg SQL| PG[("PostgreSQL (:5432)")]
    API -->|Disk I/O| Uploads["backend/uploads/"]
    API -->|HTTP + x-internal-key| AI["FastAPI AI Service (:8000)"]
    AI -->|psycopg2 Read| PG
    AI -->|Local CPU| Whisper["HF Whisper (openai/whisper-base) + FFmpeg"]
    AI -->|LangChain ChatGroq| Groq["GroqCloud API (openai/gpt-oss-120b)"]
    AI -->|HF sentence-transformers| Chroma[("ChromaDB (ai-service/chroma_data)")]
```

### Current Service Responsibilities
- **Frontend (`frontend/`)**: Single-page React 18 application (`src/App.jsx`) communicating with Express via Axios (`src/api.js`) with JWT stored in `localStorage`. Polls `/api/meetings/:id` every 4 seconds during transcription/summarization.
- **Express Backend (`backend/`)**: Owns user authentication (`bcryptjs` + `jsonwebtoken`), CRUD endpoints, multipart file upload (`multer` -> `backend/uploads/`), PDF/CSV generation (`pdfkit`), and in-process async triggers (`void runTranscription()`, `void runSummary()`).
- **FastAPI AI Service (`ai-service/`)**: Protected by shared `x-internal-key` header (`security.py`). Performs FFmpeg WAV conversion, CPU Whisper transcription (`whisper_service.py`), Groq JSON summarization + deterministic deadline resolution (`llm_service.py`, `date_resolver.py`), ChromaDB vector indexing/search (`rag/store.py`), and LangChain tool-calling Q&A (`agents/meeting_agent.py`).

### Architectural Limitations in Baseline
1. **In-Process Fire-and-Forget Jobs:** Server restart aborts active transcriptions/summaries (`recoverInterruptedJobs()` marks them `failed`).
2. **Dual Direct DB Access:** Both Express (`pg`) and FastAPI (`psycopg2`) connect directly to PostgreSQL; FastAPI only reads `meetings`, `participants`, `transcripts`, `summaries`, `action_items`.
3. **Single-Tenant User Scoping:** All queries scope strictly by `user_id`; no workspace/project/RBAC layer.
4. **Monolithic Frontend:** All pages and components live in `frontend/src/App.jsx`.
5. **Local Disk Dependencies:** `backend/uploads/` and `ai-service/chroma_data/` assume single-host filesystem persistence.

---

## 2. Target Architecture (MeetMind 2.0)

```mermaid
flowchart TB
    Browser["React + Vite + Tailwind Design System"] -->|REST + JWT + SSE| API["Express API + RBAC + Rate Limiters"]
    API -->|Migrations + Transactions + FTS| PG[("PostgreSQL (Authoritative Source)")]
    API -->|Enqueue Jobs| Redis[("Redis + BullMQ")]
    API -->|Private Media Streaming| Storage["Local Storage / S3-Compatible Store"]
    Worker["BullMQ Workers (Node)"] -->|Subscribe Events| Redis
    Worker -->|Internal HTTP + x-internal-key| AI["FastAPI AI Service"]
    AI -->|Whisper + Diarization + FFmpeg| Audio["Speech Pipeline"]
    AI -->|Structured Outputs + Guardrails| Groq["GroqCloud LLM"]
    AI -->|Hybrid Dense + Rerank| Chroma[("ChromaDB (Rebuildable Index)")]
    AI -->|Read Context / Eval Metrics| PG
```

### Key Architectural Upgrades in MeetMind 2.0
- **Workspace-First Multi-Tenancy:** Every resource (`meetings`, `projects`, `action_items`, `conversations`, `evaluation_runs`) belongs to a `workspace_id` enforced by backend RBAC middleware (`Owner`, `Admin`, `Member`, `Viewer`).
- **Durable Job Queue + SSE:** BullMQ backed by Redis executes transcription, diarization, summarization, indexing, report generation, and evaluation jobs with exponential backoff, idempotency, cancellation, and real-time Server-Sent Events (SSE) progress updates.
- **PostgreSQL as Source of Truth, ChromaDB as Rebuildable Index:** PostgreSQL stores `transcript_segments`, `speakers`, structured intelligence (`decisions`, `risks`, `summaries`), and `tsvector` FTS indexes; ChromaDB stores speaker/timestamp-aware embeddings tagged with `workspace_id`, `meeting_id`, and `embedding_version`, rebuildable at any time.
- **Evidence-Grounded AI Pipeline:** LangChain prompts and structured output schemas bind every decision, task, and risk to transcript segment IDs and timestamps, treating transcript text strictly as untrusted data.
- **Observable & Tested:** Structured logging, `/api/health` + `/api/system/status` worker telemetry, Docker Compose orchestration, and GitHub Actions CI.
