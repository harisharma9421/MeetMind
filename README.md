# MeetMind 2.0 — AI Meeting Intelligence Platform

MeetMind is a local-first AI meeting intelligence and collaborative task workspace built with React, Node.js/Express, PostgreSQL, Python/FastAPI, Faster-Whisper, WeSpeaker ONNX, Groq (`openai/gpt-oss-120b`), LangChain, and ChromaDB.

---

## Project Tasks & Core Capabilities

- [x] **FFmpeg-Free Media Pipeline:** PyAV, SciPy, and NumPy decoding across `.wav`, `.mp3`, `.mp4`, `.m4a`, `.webm`, `.ogg`, `.flac`, and `.aac`, plus single-pass lossless FLAC compression for uploads over 100 MB (no external FFmpeg binary required).
- [x] **Fast CPU Transcription:** Faster-Whisper (`CTranslate2 INT8` + Silero VAD) with Transformers fallback, configurable quality modes (`fast`, `balanced`, `high_accuracy`), real-time SSE progress, cooperative cancellation, and SRT/WebVTT/TXT/JSON/PDF exports.
- [x] **Speaker Diarization & Correction:** `WeSpeaker ResNet34-LM` ONNX speaker embeddings (`auto`, `single`, `exact`, `range` modes), overlap-sum segment alignment, speaker rename/merge, and segment reassignment without re-transcribing.
- [x] **Long-Meeting Summarization & Rate-Limit Recovery:** Token-aware Map-Reduce + hierarchical reduction backed by PostgreSQL chunk checkpoints (`summarization_checkpoints`), centralized Groq TPM/RPM budgeting (`GroqRequestManager`), automatic `429` retry-delay recovery, and `paused` quota resume.
- [x] **Grounded RAG Meeting Assistant:** Speaker- and timestamp-aware ChromaDB indexing + PostgreSQL search scoped strictly by workspace permissions.
- [x] **Task Management, Kanban & Calendar:** Review-before-publish AI task extraction (`suggested` -> `draft` -> `approved`), 4-column drag-and-drop Kanban board (`Backlog`, `Doing`, `Review`, `Done`), interactive monthly Calendar, and CSV export.
- [x] **Local PostgreSQL Async Processing:** Durable PostgreSQL job queue (`processing_jobs`) with real-time SSE updates — zero Redis, BullMQ, or Docker dependencies.
- [x] **Datasets & AI Evaluation:** Reproducible dataset subset scripts (`datasets/`) and benchmark suites (`evaluation/`) measuring ASR (`WER`/`CER`), Diarization (`DER`/`JER`), Summarization (`ROUGE`), Action Extraction (`P/R/F1`), and RAG (`Recall@K`/`MRR`).

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 6, Tailwind CSS, React Router, Recharts, `@dnd-kit` |
| **Backend** | Node.js 20+, Express, PostgreSQL (`pg`), JWT, Helmet |
| **AI Service** | Python 3.10+, FastAPI, PyAV (`av`), Faster-Whisper, WeSpeaker ONNX (`onnxruntime`), Groq + LangChain, ChromaDB |

---

## Quick Start

### 1. Backend (Express + PostgreSQL)

```powershell
cd backend
copy .env.example .env   # Configure DATABASE_URL, JWT_SECRET, INTERNAL_API_KEY
npm install
npm run db:migrate
npm run dev              # Runs on http://localhost:5000
```

### 2. AI Service (FastAPI)

```powershell
cd ai-service
copy .env.example .env   # Configure DATABASE_URL, GROQ_API_KEY, INTERNAL_API_KEY
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

### 3. Frontend (React + Vite)

```powershell
cd frontend
npm install
npm run dev              # Runs on http://localhost:5173
```

---

## Running Tests & Benchmarks

```powershell
# Python tests (AI service, datasets, evaluation, training)
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests training\tests

# Backend tests
npm --prefix backend test

# Frontend production build check
npm --prefix frontend run build
```

---

## Documentation

Full architecture, database migrations, API contracts, and evaluation reports are in [`docs/`](docs/):
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) & [DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md)
- [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md)
- [SPEAKER_DIARIZATION.md](docs/SPEAKER_DIARIZATION.md) & [TRANSCRIPTION_ARCHITECTURE.md](docs/TRANSCRIPTION_ARCHITECTURE.md)
- [BACKGROUND_PROCESSING.md](docs/BACKGROUND_PROCESSING.md) & [MEDIA_PROCESSING.md](docs/MEDIA_PROCESSING.md)
- [AI_EVALUATION.md](docs/AI_EVALUATION.md) & [DATASET_CATALOG.md](docs/DATASET_CATALOG.md)
