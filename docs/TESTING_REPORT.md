# MeetMind 2.0 — Automated Testing & Verification Report

## 1. Python Test Suite (`ai-service/tests`, `datasets/tests`, `evaluation/tests`, `training/tests`)

Command:
```powershell
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests training\tests
```

Results (**27/27 passed**, `0` failures, `0` warnings):
- `ai-service/tests/test_api_contracts.py` (3 tests): `/health` PyAV/no-FFmpeg verification, `/ai/evaluate` internal-key auth, `/ai/transcribe/stream` NDJSON progress & result.
- `ai-service/tests/test_audio_decoder.py` (9 tests): PyAV/SciPy decoding across `.wav`, `.mp3`, `.mp4`, `.m4a`, `.webm`, `.ogg`, `.flac` and corrupted/empty/video-only validation.
- `ai-service/tests/test_whisper_and_diarization.py` (6 tests): numpy array Whisper inference, 2-speaker sine alignment, single-speaker mode + volume-invariance diarization (`speakerCount == 1`), quality modes & `ModelManager` singleton reuse, `FasterWhisper` streaming progress, and `TransformersEngine` clean kwargs.
- `datasets/tests/test_dataset_pipeline.py` (2 tests), `evaluation/tests/test_evaluation_metrics.py` (5 tests), `training/tests/test_training_scripts.py` (2 tests).

## 2. Node.js Backend Tests (`backend/tests`)

Command:
```powershell
cd backend; npm test
```

Results (**18/18 passed**, `0` failed):
- `evaluation_and_datasets.test.js` (3 tests), `jobs_and_upload.test.js` (4 tests), `migrations.test.js` (2 tests), `rbac.test.js` (4 tests), `subtitle.test.js` (2 tests), `task_approval_and_kanban.test.js` (3 tests: `cleanStatus` Kanban + legacy alias normalization, `cleanApprovalStatus`, CSV status formatting).

## 3. Diarization Evaluation & Live PostgreSQL Integration Verification

- **Single-speaker uploads (`diarize_audio`):** `65eb1823-9cba-4917-9fa0-a77bc11d3fad.mp4` (`498.8s`) detected `1` speaker (`1.445s` `auto`, `0.018s` `single`); `e2c9445a-c173-456d-af25-df156ab162bf.webm` (`73.0s`) detected `1` speaker (`0.076s` `auto`, `0.003s` `single`).
- **AMI 4-speaker benchmark (`evaluation/results/speaker_diarization_benchmark_20261216_110456.json`):** `DER = 0.6459`, `JER = 0.5520`, `speaker_attribution_accuracy = 0.5024`, `avg_speaker_count_error = 1.0`, `avg_latency_ms = 232.22 ms`.
- **PostgreSQL Integration Check:** Verified `mergeSpeakers` (`3 -> 1` speaker preserving timestamps), non-auto-publish summarization (`listActionItems == 0`, `dashboardModel == 0`), idempotent `createDraftsFromSuggestions`, re-summarize draft preservation, transactional `approveAndPublishDrafts` (`backlog`), and `moveActionItem` (`doing -> done` sets `completed_at`, `done -> review` clears `completed_at`).

## 4. Frontend Production Build

Command:
```powershell
cd frontend; npm run build
```
Result: **Succeeded** (`vite build` transformed `2,108` modules -> `dist/assets/index-Ct87bLyT.js`, `960.63 kB`).
