# MeetMind 2.0 — Production-Grade AI Meeting Intelligence Platform

MeetMind is a workspace-scoped AI meeting intelligence platform for private recording capture, FFmpeg-free audio/video decoding, Whisper timestamped transcription, speaker diarization, structured Groq/LangChain summaries, ChromaDB semantic Q&A, action item tracking, and reproducible AI evaluation.

## Architecture Overview

- **`frontend/`**: React 19, Vite 6, Tailwind CSS, React Router v7, Recharts, Lucide icons, MediaRecorder browser capture, audio-synced transcript workspace, fetch-based SSE job progress, and AI evaluation dashboard.
- **`backend/`**: Node.js + Express REST API, PostgreSQL (`pg` + versioned SQL migrations), BullMQ + Redis durable job queues (with optional `JOB_QUEUE_MODE=inline` for Redis-free local dev), authenticated SSE streaming, `file-type` magic-byte upload checks, SRT/WebVTT/TXT/JSON/PDF/CSV exports, Helmet + rate limiting, and Workspace RBAC (`Owner`, `Admin`, `Member`, `Viewer`).
- **`ai-service/`**: Python + FastAPI service featuring centralized **PyAV + SciPy + NumPy** decoding (zero external FFmpeg executable required), array-based Hugging Face **Whisper** ASR, optional **Pyannote.audio 3.1 / CPU MFCC** speaker diarization, **Groq + LangChain** structured analysis, and local Hugging Face embeddings (`sentence-transformers/all-MiniLM-L6-v2`) with **ChromaDB**.
- **`datasets/`**: Reproducible HF streaming subset downloader (`Audio(decode=False)` -> PyAV/SciPy WAV), schema validation, transcript/audio preprocessing, leakage-free group splits, and JSON/CSV stats.
- **`evaluation/`**: Benchmark suites & metrics for ASR (`WER`/`CER`), Diarization (`DER`/`JER`), Summarization (`ROUGE-1/2/L`), Action Extraction (`P`/`R`/`F1`), and RAG (`Recall@K`/`MRR`), persisted to PostgreSQL.

## Prerequisites

- **Node.js 20+** and **npm**
- **Python 3.10+** (verified on Python 3.13)
- **PostgreSQL 14+**
- **Redis 7+** (optional via Docker Compose; set `JOB_QUEUE_MODE=inline` in `backend/.env` if running locally without Redis)
- **Groq API Key** (required for AI summarization and grounded assistant Q&A)

> **No system FFmpeg executable required:** PyAV wheels (`av>=14.0.0`) bundle native FFmpeg shared libraries directly inside the Python virtual environment, and `scipy.io.wavfile` handles uncompressed WAV files natively.

## Setup & Local Execution (Windows / Linux / macOS)

### 1. Start PostgreSQL and Redis (Docker option)

```powershell
docker compose up -d postgres redis
```
Or point `DATABASE_URL` in `backend/.env` and `ai-service/.env` to your local PostgreSQL instance and set `JOB_QUEUE_MODE=inline` if Redis is not running.

### 2. Configure & Start Backend

```powershell
cd backend
copy .env.example .env   # set DATABASE_URL, JWT_SECRET, INTERNAL_API_KEY
npm install
npm run db:migrate
npm run dev              # http://localhost:5000
```

### 3. Configure & Start AI Service

```powershell
cd ai-service
copy .env.example .env   # set DATABASE_URL, GROQ_API_KEY, INTERNAL_API_KEY
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

### 4. Start Frontend

```powershell
cd frontend
npm install
npm run dev              # http://localhost:5173
```

## Datasets & Reproducible Benchmarks

```powershell
# Download bounded dataset subset (no FFmpeg executable or torchcodec needed)
.\ai-service\.venv\Scripts\python.exe datasets\scripts\download_datasets.py --dataset librispeech_clean --max-samples 3

# Run benchmarks and persist to PostgreSQL
.\ai-service\.venv\Scripts\python.exe evaluation\scripts\run_benchmarks.py --suite summarization --records datasets\processed\dialogsum_norm.jsonl --max-samples 10 --save-db
.\ai-service\.venv\Scripts\python.exe evaluation\scripts\run_benchmarks.py --suite transcription --records datasets\raw\librispeech_clean\validation\records.jsonl --model openai/whisper-base --language en --max-samples 3 --save-db
```

## Automated Test Commands

```powershell
# Python unit & contract tests (decoder, Whisper, diarization, dataset pipeline, metrics, FastAPI routes)
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests

# Backend Node.js unit & controller tests
cd backend; npm test

# Frontend production build check
cd frontend; npm run build
```

## Documentation Index

- [MEDIA_PROCESSING.md](docs/MEDIA_PROCESSING.md)
- [DATASET_CATALOG.md](docs/DATASET_CATALOG.md) & [DATASET_PIPELINE.md](docs/DATASET_PIPELINE.md)
- [TRANSCRIPTION_ARCHITECTURE.md](docs/TRANSCRIPTION_ARCHITECTURE.md) & [SPEAKER_DIARIZATION.md](docs/SPEAKER_DIARIZATION.md)
- [BACKGROUND_PROCESSING.md](docs/BACKGROUND_PROCESSING.md)
- [AI_EVALUATION.md](docs/AI_EVALUATION.md)
- [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md)
- [TESTING_REPORT.md](docs/TESTING_REPORT.md) & [IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md)
