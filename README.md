# MeetMind 2.0 — Local AI Meeting Intelligence Platform

MeetMind is a workspace-scoped AI meeting intelligence platform for private recording capture, FFmpeg-free audio/video decoding, Whisper timestamped transcription, speaker diarization, structured Groq/LangChain summaries, ChromaDB semantic Q&A, action item tracking, reproducible model training, and AI evaluation.

## Architecture Overview

- **`frontend/`**: React 19, Vite 6, Tailwind CSS, React Router v7, Recharts, Lucide icons, MediaRecorder capture, audio-synced transcript workspace, fetch-based SSE job progress, AI evaluation/training history, and dataset catalog UI.
- **`backend/`**: Node.js + Express REST API, PostgreSQL (`pg` + sequential migrations), lightweight **PostgreSQL-backed local async runner** + SSE event streaming, `file-type` magic-byte upload validation, SRT/WebVTT/TXT/JSON/PDF/CSV exports, Helmet + rate limiting, and Workspace RBAC (`Owner`, `Admin`, `Member`, `Viewer`). No Redis, BullMQ, or Docker required.
- **`ai-service/`**: Python + FastAPI service featuring centralized **PyAV + SciPy + NumPy** decoding (zero external FFmpeg executable), **Faster-Whisper (CTranslate2 INT8 + Silero VAD)** primary ASR with optional Hugging Face **Transformers** fallback, singleton **`ModelManager`** lifecycle cache, optional **Pyannote.audio 3.1 / CPU MFCC** speaker diarization, **Groq + LangChain** structured analysis, and configurable Hugging Face sentence-transformer embeddings with **ChromaDB**.
- **`datasets/`**: Reproducible Hugging Face subset downloader (`Audio(decode=False)` -> PyAV/SciPy WAV), validation, transcript/audio preprocessing, group-isolated splits, and JSON/CSV statistics.
- **`evaluation/` & `training/`**: Benchmark suites (`WER`/`CER`, `DER`/`JER`, `ROUGE`/`semantic_similarity`, Action Extraction `P`/`R`/`F1`, RAG `Recall@K`/`MRR`) persisted in PostgreSQL, plus CPU-compatible training & experiment logs.

## Prerequisites

- **Node.js 20+** and **npm**
- **Python 3.10+** (verified on Python 3.13)
- **PostgreSQL 14+**
- **Groq API Key** (for AI summarization and grounded assistant Q&A)

> **Zero external dependencies for media or queues:** PyAV (`av>=14.0.0`) bundles native FFmpeg shared libraries directly inside the Python virtual environment, and Express executes background jobs locally using PostgreSQL + Node.js without Redis or Docker.

## Local Setup & Startup Commands

### 1. Create the Database & Configure Backend

```powershell
cd backend
copy .env.example .env   # set DATABASE_URL, JWT_SECRET, INTERNAL_API_KEY
npm install
npm run db:migrate
npm run dev              # http://localhost:5000
```

### 2. Configure & Start AI Service

```powershell
cd ai-service
copy .env.example .env   # set DATABASE_URL, GROQ_API_KEY, INTERNAL_API_KEY
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

### 3. Start Frontend

```powershell
cd frontend
npm install
npm run dev              # http://localhost:5173
```

## Datasets, Benchmarks & Training

```powershell
# Download bounded dataset subset (no FFmpeg CLI or torchcodec required)
.\ai-service\.venv\Scripts\python.exe datasets\scripts\download_datasets.py --dataset ami_ihm --max-samples 12

# Run benchmarks and persist results to PostgreSQL
.\ai-service\.venv\Scripts\python.exe evaluation\scripts\run_benchmarks.py --suite diarization --records datasets\processed\ami_diarization\records.jsonl --save-db
.\ai-service\.venv\Scripts\python.exe evaluation\scripts\run_benchmarks.py --suite summarization --records datasets\processed\dialogsum_norm.jsonl --max-samples 10 --use-groq --save-db
```

## Automated Tests & Verification

```powershell
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests training\tests
cd backend; npm test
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
