# MeetMind

MeetMind is a private meeting workspace for recordings, transcripts, AI-generated summaries, decisions, action items, and grounded Q&A. This repository contains a React/Vite frontend, Express/PostgreSQL API, and a Python/FastAPI AI service.

## Architecture

- `frontend/` — React, Vite, Tailwind CSS, React Router, Axios, Lucide, Recharts.
- `backend/` — Express REST API, JWT authentication, PostgreSQL access, uploads, PDF and CSV reports.
- `ai-service/` — FastAPI service for Hugging Face Whisper transcription, Groq chat completion through LangChain, and local Hugging Face embeddings. ChromaDB stores transcript vectors for retrieval.
- `database/schema.sql` — PostgreSQL tables and indexes. `database/sample_meeting.txt` is sample transcript content, not production seed data.

Meeting and task data is scoped to the authenticated account. AI-generated summaries and tasks can be reviewed and edited. The assistant uses retrieved transcript excerpts and saved task data; it should be treated as a meeting aid and its output verified.

## Requirements

- Node.js 20 or newer and npm.
- Python 3.10 or newer (Python 3.11 is a good default for the Transformers dependencies).
- PostgreSQL 14 or newer.
- FFmpeg installed and available on `PATH` for audio/video transcription.
- A Groq API key for summaries and assistant answers. The key is only used by the AI service and must not be put in the frontend.
- An internet connection on first AI-service startup to download the local sentence-transformer embedding model and Whisper model.

Whisper downloads its pretrained model on the first transcription request. The model is `openai/whisper-base` by default and runs on CPU. MP4 transcription extracts audio with FFmpeg.

## Local setup

### 1. Create the database

Create a PostgreSQL database named `meetmind` (or choose another name and use it in `DATABASE_URL`). For example, from `psql` as a database administrator:

```sql
CREATE DATABASE meetmind;
```

### 2. Configure the Express API

Copy `backend/.env.example` to `backend/.env`. Set `DATABASE_URL`, a long random `JWT_SECRET`, and `INTERNAL_API_KEY`. The internal key must match the value in `ai-service/.env`.

From the repository root:

```powershell
cd backend
npm install
npm run db:init
npm run dev
```

The API listens on `http://localhost:5000`. `npm run seed` creates a development account and sample records; its credentials are printed by the script. Only use it in a local development database.

### 3. Configure and start the AI service

Copy `ai-service/.env.example` to `ai-service/.env`. Configure:

```dotenv
GROQ_API_KEY=your-groq-api-key
GROQ_MODEL=openai/gpt-oss-120b
HUGGINGFACE_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
INTERNAL_API_KEY=the-same-value-as-backend
DATABASE_URL=postgresql://postgres:your-password@localhost:5432/meetmind
```

The AI service reads PostgreSQL to retrieve transcripts and tasks. Keep `DATABASE_URL` pointed at the same database as the Express API.

In a second terminal from the repository root:

```powershell
cd ai-service
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --port 8000
```

On macOS/Linux, activate with `source .venv/bin/activate`. The first call that uses Whisper downloads the model. To use a smaller/larger supported Whisper checkpoint, set `WHISPER_MODEL` in `ai-service/.env`.

### 4. Start the frontend

Copy `frontend/.env.example` to `frontend/.env` if the API is not at its default URL. From the repository root, in a third terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`), register an account, and add a meeting. Vite's production build is created with `npm run build`.

## Processing a meeting

1. Create a meeting and paste a transcript, or upload MP3/WAV/MP4 (maximum 100 MB by default).
2. For a recording, wait for Whisper transcription. Video audio extraction requires FFmpeg.
3. Review or edit the transcript. Saving it refreshes the user's ChromaDB index.
4. Generate a summary to create discussion points, decisions, takeaways, and action items.
5. Review and edit generated details. Manage task status and owners on Action items.
6. Ask the assistant a meeting question. Retrieved answers include source meeting links when matches are found.
7. Download a meeting PDF report or export tasks as CSV.

If Groq is not configured, the app reports that AI processing is unavailable rather than substituting fake output. PostgreSQL stores the source of truth; ChromaDB is a retrieval index and can be rebuilt from a meeting's detail page when needed. Transcript embeddings are generated locally with the configured Hugging Face sentence-transformer; Groq does not provide the embeddings used by this RAG setup. After changing embedding providers/models, reindex existing transcripts so their vectors are written into the new embedding collection.

## API overview

Except for registration, login, and health checks, Express endpoints require `Authorization: Bearer <JWT>`. JSON bodies use camelCase fields. Error responses have an `error` message.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account (`name`, `email`, `password`) |
| `POST` | `/api/auth/login` | Sign in; returns `{ token, user }` |
| `GET` | `/api/auth/profile` | Get the authenticated profile |
| `GET` | `/api/health` | Express/PostgreSQL health check |
| `GET` | `/api/system/status` | AI service, Groq, embeddings, Whisper, and FFmpeg status |
| `GET` | `/api/dashboard` | Database-backed counts, recent meetings, deadlines, and activity |
| `POST` | `/api/meetings` | Create meeting and optionally save transcript; consent acknowledgement required |
| `GET` | `/api/meetings?search=` | List/search the signed-in user's meetings |
| `GET` | `/api/meetings/:id` | Meeting, participants, transcript, summary, and tasks |
| `PUT` | `/api/meetings/:id` | Update meeting title/date/participants |
| `DELETE` | `/api/meetings/:id` | Delete owned meeting, recording, and vector index |
| `POST` | `/api/meetings/:id/upload` | Multipart upload (`file`) |
| `POST` | `/api/meetings/:id/transcribe` | Start asynchronous Whisper transcription (returns `202`) |
| `GET` / `PUT` | `/api/meetings/:id/transcript` | Read or save transcript text |
| `POST` | `/api/meetings/:id/summarize` | Start asynchronous Groq analysis (returns `202`) |
| `PUT` | `/api/meetings/:id/summary` | Edit the saved summary and lists |
| `POST` | `/api/meetings/:id/reindex` | Rebuild semantic-search chunks for an owned transcript |
| `GET` | `/api/meetings/:id/report` | Read report data |
| `GET` | `/api/meetings/:id/report/pdf` | Download a PDF report |
| `GET` | `/api/meetings/:id/media` | Stream an owned recording |
| `GET` | `/api/action-items` | List tasks; optional `status`, `meetingId`, `assignee`, `search` filters |
| `POST` | `/api/action-items` | Add a task (`meetingId`, `taskDescription`, optional owner/deadline/priority) |
| `PUT` | `/api/action-items/:id` | Edit task fields/status |
| `DELETE` | `/api/action-items/:id` | Delete an owned task |
| `GET` | `/api/action-items/export` | Export tasks as CSV (supports status/meeting/assignee filters) |
| `GET` | `/api/assistant/conversations` | List the user's conversations |
| `GET` | `/api/assistant/conversations/:id` | Read an owned conversation |
| `POST` | `/api/assistant/chat` | Send `{ message, conversationId? }`; returns answer, sources, and messages |

The AI service has its own health endpoint at `GET http://localhost:8000/health`. Its internal `/ai/*` routes require the shared `x-internal-key` header and are intended to be called by Express.

## Generative AI concepts in this project

- A pretrained transformer-based model served by Groq generates language (summaries and grounded answers); conventional discriminative ML classifies labels instead of generating these meeting artifacts.
- Whisper is a pretrained speech-recognition model that converts audio to text; the application does not train a model.
- LangChain manages prompts, Groq calls, and the assistant's small set of validated tools.
- Transcript chunks are embedded locally with a Hugging Face sentence-transformer and stored in ChromaDB. User-scoped similarity search retrieves excerpts that are provided to Groq as RAG context.
- Short conversation history supports follow-up questions. PostgreSQL and ownership checks remain authoritative for meetings and tasks.
- Generated outputs are marked as AI-generated and editable. Missing owners or dates should remain “Not specified”; users should confirm recording consent before upload.

## Troubleshooting

- **PostgreSQL unavailable:** Check that PostgreSQL is running, `DATABASE_URL` is correct in both backend and AI service, and `npm run db:init` completed.
- **AI service unavailable:** Start Uvicorn on port 8000 and confirm `AI_SERVICE_URL` in `backend/.env`.
- **AI API authentication error:** Set the same `INTERNAL_API_KEY` in both server `.env` files, then restart both services.
- **Groq not configured / quota issue:** Check `GROQ_API_KEY`, `GROQ_MODEL`, model availability, and Groq limits in the AI service environment.
- **Transcription fails:** Confirm FFmpeg is on `PATH`, the upload is a valid supported file, and the machine has space/network access for the first Whisper model download.
- **RAG returns no results:** Confirm a transcript is saved and indexed. Open the meeting and use its reindex action after correcting AI configuration.

## Development checks

- Frontend production compilation: `cd frontend; npm run build`
- Backend syntax check: `cd backend; node --check server.js`
- AI service import/start check: `cd ai-service; python -m uvicorn app.main:app --port 8000`
- API smoke checks: use `/api/health`, `/api/system/status`, and the authenticated endpoints in Postman.

No production API keys or database passwords belong in source control. `.env` files are ignored; use the `.env.example` files as templates.
