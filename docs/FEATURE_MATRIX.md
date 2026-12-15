# MeetMind 2.0 — Feature Matrix (Current vs. Target)

Legend: **Implemented** = functional code present (pending env repair to run); **Partial** = basic version exists; **Not Implemented** = missing in current repo.

| Domain | Feature | Current Status | Code Location / Gap Notes | Target Phase |
| --- | --- | --- | --- | --- |
| **Auth & Security** | Email/password register & login | Implemented | `backend/controllers/authController.js` | Phase 0 / 11 |
| | JWT auth middleware | Implemented | `backend/middleware/auth.js` | Phase 11 |
| | Refresh token rotation & logout revocation | Not Implemented | Only 7d access JWT in `localStorage` | Phase 11 |
| | Rate limiting, Helmet, UUID validation | Not Implemented | Missing in `backend/server.js` | Phase 11 |
| | Recording consent acknowledgement | Partial | Boolean `consent_acknowledged` on meeting creation; needs audit/timestamp | Phase 11 |
| **UI / UX** | Responsive sidebar & core pages | Implemented | Monolithic `frontend/src/App.jsx` & `styles.css` | Phase 1 |
| | Stitch Design System + modular Tailwind UI | Not Implemented | Tailwind imported but unused | Phase 1 |
| | Landing page, Onboarding, Kanban, Calendar, Health, Eval UI | Not Implemented | Only 7 basic routes exist | Phase 1, 8, 9 |
| | Toast notifications, skeletons, confirm modals | Not Implemented | Uses `window.confirm` and plain alerts | Phase 1 |
| **Workspaces & RBAC** | Multi-workspace, Teams, Projects | Not Implemented | Single-user `user_id` ownership only | Phase 7 |
| | Roles (Owner, Admin, Member, Viewer) & invites | Not Implemented | No roles/memberships tables | Phase 7 |
| | Comments, Notifications, Audit Logs | Not Implemented | Missing tables & endpoints | Phase 7, 10 |
| **Capture & Audio** | MP3/WAV/MP4 upload + validation | Partial | Extension-only check in `upload.js`; 100 MB limit | Phase 3, 11 |
| | Browser audio recording | Not Implemented | No MediaRecorder UI | Phase 3 |
| | FFmpeg preprocessing & Whisper CPU transcription | Implemented | `ai-service/app/services/whisper_service.py` (no timestamps) | Phase 3 |
| | Timestamped segments & SRT/VTT export | Not Implemented | `return_timestamps=False` currently | Phase 3 |
| | Speaker diarization & editable speaker labels | Not Implemented | No diarization model or `speakers` table | Phase 3 |
| | Language detection & multilingual transcription | Not Implemented | Default Whisper English/auto text only | Phase 3 |
| | Audio-transcript sync & transcript search | Not Implemented | Plain `<textarea>` / `<div>` only | Phase 3 |
| | Live transcription | Not Implemented | Post-batch enhancement | Phase 3 |
| **Async Jobs** | Async transcribe/summarize (`202` + status) | Partial | In-process `void` calls; 4s frontend polling | Phase 4 |
| | Redis + BullMQ durable queues & retries | Not Implemented | Redis/BullMQ absent | Phase 4 |
| | Real-time SSE/WebSocket progress & cancel | Not Implemented | No SSE/WS or job cancellation | Phase 4 |
| **AI Intelligence** | Groq summarization + JSON extraction | Implemented | `ai-service/app/services/llm_service.py` | Phase 5 |
| | Deadline date normalization | Implemented | `ai-service/app/services/date_resolver.py` | Phase 5 |
| | Risks, blockers, open questions, chapters, agenda coverage | Not Implemented | Only summary, points, decisions, problems, plans, takeaways | Phase 5 |
| | Evidence citations (segment IDs + timestamps) | Not Implemented | No segment IDs or quote attribution | Phase 5 |
| | Prompt & output versioning + approval workflow | Not Implemented | Overwrites `summaries` row & `ai_generated` tasks | Phase 5 |
| **RAG & Assistant** | Local HF embeddings + ChromaDB indexing | Implemented | `ai-service/app/rag/store.py` (800/120 char split) | Phase 6 |
| | LangChain tool-calling assistant + chat history | Implemented | `ai-service/app/agents/meeting_agent.py` | Phase 6 |
| | Speaker/timestamp-aware chunking | Not Implemented | Plain character splitting | Phase 6 |
| | Hybrid PG FTS + Vector search + Reranking | Not Implemented | Vector-only `similarity_search` | Phase 6 |
| | Workspace/project metadata filtering & rebuild | Partial | `user_id` filter + per-meeting reindex only | Phase 6 |
| **Tasks & Reports** | Action item CRUD, filters, CSV export | Implemented | `actionItemController.js`, `reportService.js` | Phase 8 |
| | PDF meeting report | Implemented | `reportService.js` via `pdfkit` | Phase 8 |
| | Kanban, Calendar, dependencies, reminders, AI review gate | Not Implemented | List view & inline status dropdown only | Phase 8 |
| | Pre-meeting briefing generation | Not Implemented | Not built | Phase 8 |
| **Datasets & Evals** | Dataset download/cleaning/split pipeline | Not Implemented | Only `database/sample_meeting.txt` | Phase 2 |
| | Analytics dashboard (participation, latency, overdue) | Partial | Basic 4 counters + 6-mo meeting count chart | Phase 9 |
| | AI Evaluation framework & Eval dashboard | Not Implemented | No WER/CER/DER/ROUGE/RAG benchmarks | Phase 9 |
| **DevOps & QA** | Dockerfiles, Compose, GitHub Actions CI | Not Implemented | Manual local startup only | Phase 12 |
| | Automated tests (FE, BE, AI, E2E, RBAC) | Not Implemented | Only `date_resolver.py` `__main__` check | Phase 12 |
