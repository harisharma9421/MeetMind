# MeetMind 2.0 — API Documentation (Baseline + Planned Extensions)

Base URL (Express API): `http://localhost:5000/api`  
AI Service Internal URL (FastAPI): `http://127.0.0.1:8000` (requires `x-internal-key` header on `/ai/*`)  
Authentication: `Authorization: Bearer <JWT>` (except `/api/auth/register`, `/api/auth/login`, `/api/health`)

---

## 1. Existing Express API Endpoints (Implemented)

### Authentication (`/api/auth`)
| Method | Path | Auth | Request Body / Params | Response |
| --- | --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | `{ name, email, password }` | `201`: `{ token, user }` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `200`: `{ token, user }` |
| `GET` | `/api/auth/profile` | JWT | — | `200`: `{ user }` |

### Health & Dashboard (`/api`)
| Method | Path | Auth | Purpose | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Express + PostgreSQL liveness | `200` / `503`: `{ status, database }` |
| `GET` | `/api/system/status` | JWT | AI service, Groq, embeddings, Whisper, FFmpeg status | `200`: `{ backend, aiService, groqConfigured, groqModel, embeddingModel, whisperModel, ffmpeg }` |
| `GET` | `/api/dashboard` | JWT | Counts, recent meetings (5), upcoming deadlines (6), 6-month activity | `200`: `{ totalMeetings, totalActionItems, pendingTasks, inProgressTasks, completedTasks, recentMeetings, upcomingDeadlines, activity }` |

### Meetings (`/api/meetings`)
| Method | Path | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `POST` | `/api/meetings` | JWT | `{ title, meetingDate, participants?, transcript?, consentAcknowledged: true }` | `201`: `{ meeting, participants, transcript, summary, actionItems, indexWarning }` |
| `GET` | `/api/meetings` | JWT | `?search=` | `200`: `{ meetings: [...] }` |
| `GET` | `/api/meetings/:id` | JWT | — | `200`: `{ meeting, participants, transcript, summary, actionItems }` |
| `PUT` | `/api/meetings/:id` | JWT | `{ title, meetingDate, participants }` | `200`: full meeting payload |
| `DELETE` | `/api/meetings/:id` | JWT | — | `200`: `{ message }` (deletes file + Chroma vectors) |
| `POST` | `/api/meetings/:id/upload` | JWT | Multipart `file` (`.mp3`, `.wav`, `.mp4`, <=100MB) | `200`: full meeting payload |
| `POST` | `/api/meetings/:id/transcribe` | JWT | — | `202`: `{ message, ...meetingPayload }` |
| `GET` | `/api/meetings/:id/transcript` | JWT | — | `200`: `{ transcript }` |
| `PUT` | `/api/meetings/:id/transcript` | JWT | `{ transcriptText }` | `200`: `{ ...meetingPayload, indexWarning }` |
| `POST` | `/api/meetings/:id/summarize` | JWT | — | `202`: `{ message, ...meetingPayload }` |
| `PUT` | `/api/meetings/:id/summary` | JWT | `{ shortSummary, detailedSummary, discussionPoints, decisions, problems, futurePlans, keyTakeaways }` | `200`: `{ summary }` |
| `POST` | `/api/meetings/:id/reindex` | JWT | — | `200`: `{ message }` |
| `GET` | `/api/meetings/:id/report` | JWT | — | `200`: full meeting payload |
| `GET` | `/api/meetings/:id/report/pdf` | JWT | — | `200`: `application/pdf` stream |
| `GET` | `/api/meetings/:id/media` | JWT | — | `200`: media file stream |

### Action Items (`/api/action-items`)
| Method | Path | Auth | Request / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/action-items` | JWT | `?status=&meetingId=&assignee=&search=` | `200`: `{ actionItems, assignees }` |
| `POST` | `/api/action-items` | JWT | `{ meetingId, taskDescription, assignedTo?, deadline?, deadlineDate?, priority? }` | `201`: `{ actionItem }` |
| `PUT` | `/api/action-items/:id` | JWT | `{ taskDescription, assignedTo, deadline, deadlineDate, priority, status }` | `200`: `{ actionItem }` |
| `DELETE` | `/api/action-items/:id` | JWT | — | `200`: `{ message }` |
| `GET` | `/api/action-items/export` | JWT | `?status=&meetingId=&assignee=` | `200`: `text/csv` download |

### AI Assistant (`/api/assistant`)
| Method | Path | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/assistant/conversations` | JWT | — | `200`: `{ conversations }` |
| `GET` | `/api/assistant/conversations/:id` | JWT | — | `200`: `{ conversation, messages }` |
| `POST` | `/api/assistant/chat` | JWT | `{ message, conversationId? }` | `200`: `{ conversationId, answer, sources, messages }` |

---

## 2. Existing FastAPI AI Service Endpoints (Internal)

| Method | Path | Auth | Body | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/health` | Public | — | `{ status, groqConfigured, groqModel, embeddingModel, whisperModel, databaseConfigured, dependencies }` |
| `POST` | `/ai/transcribe` | `x-internal-key` | Multipart `file` | `{ transcript }` |
| `POST` | `/ai/index` | `x-internal-key` | `{ meetingId, userId }` | `{ chunks }` |
| `DELETE` | `/ai/index` | `x-internal-key` | `{ meetingId, userId }` | `{ message }` |
| `POST` | `/ai/summarize` | `x-internal-key` | `{ meetingId, userId }` | Structured summary + `actionItems` JSON |
| `POST` | `/ai/assistant/chat` | `x-internal-key` | `{ userId, message, history }` | `{ answer, sources }` |

---

## 3. Planned MeetMind 2.0 API Extensions

- **Auth & Sessions:** `POST /api/auth/refresh`, `POST /api/auth/logout`, `DELETE /api/auth/account`.
- **Workspaces, Teams & Projects (Phase 7):** `/api/workspaces`, `/api/workspaces/:id/members`, `/api/workspaces/:id/invitations`, `/api/workspaces/:id/teams`, `/api/workspaces/:id/projects`, `/api/workspaces/:id/audit-logs`, `/api/notifications`.
- **Jobs & Streaming (Phase 4):** `GET /api/jobs/:id`, `POST /api/jobs/:id/cancel`, `POST /api/jobs/:id/retry`, `GET /api/meetings/:id/events` (SSE).
- **Transcript Segments, Speakers & Exports (Phase 3):** `GET/PUT /api/meetings/:id/segments`, `PUT /api/meetings/:id/speakers/:speakerId`, `GET /api/meetings/:id/transcript/export?format=srt|vtt`.
- **Intelligence Review & Pre-Meeting Briefings (Phase 5/8):** `POST /api/meetings/:id/summary/approve`, `GET /api/meetings/:id/summary/versions`, `POST /api/projects/:id/briefing`, `GET/PATCH /api/decisions/:id`, `GET/PATCH /api/risks/:id`.
- **Tasks Collaboration (Phase 8):** `POST /api/action-items/:id/approve`, `GET/POST /api/action-items/:id/comments`, `GET /api/action-items/:id/activity`.
- **Analytics & Evaluations (Phase 9):** `GET /api/analytics/overview`, `GET /api/evaluations/runs`, `POST /api/evaluations/runs`, `GET /api/evaluations/runs/:id`.
