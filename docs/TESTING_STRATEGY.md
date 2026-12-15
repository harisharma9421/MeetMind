# MeetMind 2.0 — Testing & Verification Strategy

## 1. Current Baseline Test Coverage (Phase 0)

| Layer | Existing Checks | Current Result |
| --- | --- | --- |
| **Frontend** | `npm run build` (Vite production bundle) | **Blocked** (`node_modules` not installed yet). |
| **Backend** | `node --check` on all `.js` files | **Passed** (syntax valid across all files); no unit/integration test suite exists. |
| **AI Service** | `python -m app.services.date_resolver` | **Passed** (7 date resolution assertions pass). `import app.main` **Failed** due to stale `.venv` and missing `langchain_core` in global Python. |
| **Database** | `npm run db:init` / `npm run seed` | **Blocked** (PostgreSQL not running on `:5432`, `node_modules` missing). |
| **End-to-End** | Manual flow only | No automated E2E tests. |

---

## 2. Target Test Pyramid (Phase 12 & Incremental Phase Gates)

1. **Frontend Unit & Component Tests (`Vitest` + `React Testing Library`):**
   - Reusable design-system components (modals, toasts, forms, tables, skeletons).
   - Transcript editor segment synchronization, task Kanban/Calendar filtering, RBAC UI visibility checks, and `api.js` interceptor behavior.
2. **Backend Unit & API Integration Tests (`node:test` or `Vitest` + `Supertest`):**
   - Auth flows (register, login, refresh token rotation, invalid creds, rate limits).
   - **Tenant & Workspace RBAC Isolation Tests:** Verify `Viewer` cannot edit/delete, non-members receive `403`/`404`, and cross-workspace queries never leak meetings, tasks, files, or chats.
   - **Upload Validation Tests:** Reject oversized files, spoofed extensions (magic-byte mismatch), and missing consent.
   - **Migration Tests:** Apply all migrations from scratch AND over a seeded 1.0 schema to guarantee non-destructive upgrades.
   - **Background Job Failure & Idempotency Tests:** Retry/backoff on transient AI failures, clean cancellation, and zero duplicate action items on retries.
3. **AI Service Unit & Pipeline Tests (`pytest` + `pytest-asyncio`):**
   - Whisper preprocessing & segment timestamp formatting (SRT/VTT generation).
   - Groq structured output parsing, grounding guardrails, `date_resolver`, and prompt-injection resistance (mocked LLM for deterministic CI + live smoke tests).
   - Hybrid RAG retrieval (workspace filter enforcement, FTS + ChromaDB RRF fusion, insufficient-evidence handling).
   - Dataset validation & leak-free meeting-level splitting tests.
4. **AI Evaluation Benchmarks (`ai-service/evaluation/`):**
   - Automated measurement scripts computing real metrics against Phase 2 subsets: **WER/CER** (ASR), **DER** (diarization), **ROUGE/BERTScore** (summaries), **P/R/F1** (action items), **Recall@K/MRR** (retrieval), **Faithfulness & Citation Accuracy** (RAG). Results persisted to `evaluation_runs` / `evaluation_metrics`.
5. **End-to-End Verification (`Playwright`):**
   - Full critical user journey:
     `Register -> Create Workspace -> Create Meeting -> Upload/Record Audio -> Transcribe -> Identify Speakers -> Review Transcript -> Generate AI Intelligence -> Approve Action Items -> Grounded Q&A -> Analytics -> PDF/CSV Report`.

---

## 3. Continuous Integration (Phase 12)

GitHub Actions workflow running on PRs/pushes:
- Frontend lint + unit tests + `vite build`.
- Backend unit + integration tests against ephemeral PostgreSQL + Redis service containers.
- AI service `pytest` suite (with mocked model inference in CI and optional benchmark job).
