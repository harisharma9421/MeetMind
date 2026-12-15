# MeetMind 2.0 — Security & Privacy Review

## 1. Existing Controls Observed in Baseline

1. **Password Hashing:** `bcryptjs` with cost factor `10` (`backend/controllers/authController.js`).
2. **JWT Authentication:** Required on all protected Express routes (`backend/middleware/auth.js`), fails startup if `JWT_SECRET` is absent (`backend/server.js`).
3. **Parameterized SQL Queries:** Express (`pg`) and FastAPI (`psycopg2`) pass bound parameters (`$1`, `%s`), preventing classic SQL injection.
4. **Account-Level Ownership Checks:** Meeting, transcript, summary, action item, conversation, and media streaming endpoints filter by `user_id` (`findOwned`, `deleteActionItem`, etc.).
5. **Path Traversal Protection:** `resolveStoredFile` (`backend/config/paths.js`) uses `path.basename(storedName)` and verifies `full.startsWith(UPLOAD_DIR)`.
6. **Internal Service Key:** FastAPI `/ai/*` routes check `x-internal-key` using `hmac.compare_digest` (`ai-service/app/security.py`).
7. **Consent Checkbox:** `POST /api/meetings` enforces `consentAcknowledged === true` (`requireConsent` in `validators.js`).
8. **Prompt Injection Framing:** `SUMMARY_SYSTEM` and `ASSISTANT_SYSTEM` instruct Groq to treat transcript content as untrusted data.

---

## 2. Vulnerabilities & Hardening Gaps Identified

| Severity | Finding | Location | Remediation (Target Phase) |
| --- | --- | --- | --- |
| **High** | **No Rate Limiting or Brute-Force Protection** on `/api/auth/login`, `/api/auth/register`, or expensive AI endpoints (`/transcribe`, `/summarize`, `/assistant/chat`). | `backend/server.js`, `routes/*.js` | Add `express-rate-limit` per IP/user (Phase 11). |
| **High** | **Long-Lived Non-Revocable JWT (`7d`) in `localStorage`**: Vulnerable to XSS exfiltration; cannot revoke tokens on sign-out or password change. | `backend/middleware/auth.js`, `frontend/src/api.js` | Short-lived access token + HTTP-only `SameSite` refresh token cookie with DB rotation/revocation (Phase 11). |
| **High** | **Extension-Only File Upload Validation**: `upload.js` checks `.mp3`/`.wav`/`.mp4` filename extension only; spoofed files reach disk and FFmpeg. | `backend/middleware/upload.js` | Inspect magic bytes (`file-type`) + `ffprobe` codec verification before storing/processing (Phase 3 & 11). |
| **Medium** | **Unused LLM Key in Backend `.env` & Stale Gemini Keys in AI `.env`**: `backend/.env` holds `GROQ_API_KEY`; `ai-service/.env` holds unused `GEMINI_*` keys. | `backend/.env`, `ai-service/.env` | Remove `GROQ_API_KEY` from `backend/.env`; align `ai-service/.env` with `.env.example` (Phase 0/11). |
| **Medium** | **Missing Security Headers (`helmet`) & Permissive Default CORS Fallback**: `FRONTEND_ORIGIN || 'http://localhost:5173'` without explicit methods/headers/CSP. | `backend/server.js` | Configure `helmet`, strict origin allowlist, `credentials` when cookies are added (Phase 11). |
| **Medium** | **Missing UUID Param Validation**: Non-UUID `:id` values hit PostgreSQL and throw `22P02` (`500 Internal server error`) instead of `400`. | `backend/routes/*.js` | Add UUID validation middleware on all `:id` params (Phase 11). |
| **Medium** | **No Workspace RBAC Layer**: Single `user_id` ownership cannot support shared teams (`Owner`/`Admin`/`Member`/`Viewer`) without strict backend query scoping. | `backend/models/*.js`, `ai-service/` | Enforce workspace membership & role checks before DB queries and ChromaDB retrieval (Phase 6 & 7). |
| **Medium** | **Orphan Temp Media Files**: `ai-service/temp/` retained a 44.7 MB `.mp4` and 15.9 MB `.wav` after an interrupted run. | `ai-service/app/routes/transcribe.py` | Startup temp-dir sweep + scheduled retention cleanup (Phase 4 & 11). |
| **Medium** | **External LLM Privacy Disclosure**: Sending transcripts to GroqCloud transfers user conversation data to a third-party API without explicit UI disclosure at processing time. | `frontend/` & `ai-service/` | Add clear disclosure banner/consent details and optional PII redaction/local-only warning (Phase 11). |
| **Low** | **No Audit Logging or Retention Deletion Policy**: Deletions, role changes, and exports are not audited; no account deletion endpoint. | `database/schema.sql`, `backend/` | Add `audit_logs`, retention jobs, and full cascade `DELETE /api/auth/account` (Phase 7, 10, 11). |

---

## 3. Privacy & Data Flow Commitments

- Uploaded recordings are stored outside public web roots and streamed only through authenticated, authorized `/api/meetings/:id/media` endpoints.
- Deleting a meeting or workspace must delete PostgreSQL records, local/object-storage media files, and ChromaDB embeddings.
- Private user recordings and transcripts must **never** be used for model training without explicit opt-in consent.
