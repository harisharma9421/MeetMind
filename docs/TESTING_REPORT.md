# MeetMind 2.0 — Automated Testing & Verification Report

## 1. Python Test Suite (`ai-service/tests`, `datasets/tests`, `evaluation/tests`)

Command:
```powershell
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests
```

Results (20/20 passed):
- `ai-service/tests/test_api_contracts.py` (2 tests):
  - `/health` verifies `mediaDecoder.ready === True`, `pyav === True`, `systemFfmpegRequired === False`, and all 8 media formats (`mp4`, `webm`, etc.).
  - `/ai/evaluate` enforces `x-internal-key` (`401` when missing/invalid) and runs real `action_extraction` evaluation returning `precision`, `recall`, `f1`.
- `ai-service/tests/test_audio_decoder.py` (9 tests):
  - Verifies zero system FFmpeg executable requirement.
  - Verifies WAV stereo-to-mono resampling and float32 normalization.
  - Parameterized PyAV decoding tests across `.mp3`, `.mp4`, `.m4a`, `.webm` (Opus), `.ogg` (Opus), and `.flac`.
  - Verifies rejection of empty files, corrupted files, and video streams without audio tracks.
- `ai-service/tests/test_whisper_and_diarization.py` (2 tests):
  - Verifies Whisper receives `{"array": np.ndarray, "sampling_rate": 16000}` cleanly with zero FFmpeg subprocesses.
  - Verifies speaker diarization turn generation and chronological segment alignment.
- `datasets/tests/test_dataset_pipeline.py` (2 tests):
  - Verifies dataset registry config schemas and group-level leakage-free split + statistics calculation.
- `evaluation/tests/test_evaluation_metrics.py` (5 tests):
  - Verifies WER/CER (`jiwer`), permutation-invariant DER (`linear_sum_assignment`), ROUGE-1/L (`rouge-score`), Action Item Precision/Recall/F1, and RAG Recall@K/Precision@K/MRR + citation coverage.

## 2. Node.js Backend Tests (`backend/tests`)

Command:
```powershell
cd backend; npm test
```

Results (13/13 passed):
- `evaluation_and_datasets.test.js` (2 tests): `listDatasets` verified catalog & local gold set; `startRun` suite validation (`400`).
- `jobs_and_upload.test.js` (3 tests): all 8 media extensions allowed; magic-byte rejection of empty and fake text uploads (`file-type`); `jobEvents` pub/sub cleanup.
- `migrations.test.js` (2 tests): sequential numbered migration validation and transactional skip/apply behavior.
- `rbac.test.js` (4 tests): `ROLE_RANK` (`Owner > Admin > Member > Viewer`), UUID validation, Viewer mutation denial (`403`).
- `subtitle.test.js` (2 tests): SRT comma vs WebVTT dot formatting, speaker label chronological ordering.

## 3. Live End-to-End Integration Smoke Test (`scratch/e2e_smoke.py`)

Executed with FFmpeg explicitly stripped from `PATH` against live PostgreSQL 18 (`5432`), Express (`5009`, `JOB_QUEUE_MODE=inline`), FastAPI (`8009`), real LibriSpeech audio, Whisper (`openai/whisper-tiny`), acoustic speaker diarization, and ChromaDB:
1. `GET /health` (FastAPI) -> `200`, `mediaDecoder.ready=True`, `systemFfmpegRequired=False`.
2. `GET /api/health` (Express) -> `200`, `database=ok`.
3. `POST /api/auth/register` -> `201` with personal workspace provisioned.
4. `GET /api/system/status` -> reported real PyAV/NumPy/SciPy, Whisper, Diarization, Groq, and Redis states.
5. `GET /api/evaluations/runs` & `GET /api/datasets` -> verified 5 persisted DB benchmark runs and downloaded subsets.
6. `POST /api/meetings/:id/upload` -> validated real `librispeech_clean_validation_00000.wav` magic bytes.
7. `POST /api/meetings/:id/transcribe` -> PyAV/SciPy decoded waveform, Whisper generated `"He was in a fevered state of mind, owing to the blight his wife's action threatened to cast upon his entire future."`, diarizer aligned `Speaker 1`, saved `transcript_segments` + `speakers`.
8. `PUT /api/meetings/:id/speakers/:speakerId` -> renamed to `Narrator`, resynced full transcript and ChromaDB.
9. `GET /api/jobs` -> confirmed persistent PostgreSQL job telemetry.
10. `GET /api/meetings/:id/transcript/export?format={srt,vtt,txt,json}` -> valid formatted subtitle & text exports.
11. `GET /api/meetings/:id/media` -> authenticated media streaming with `Accept-Ranges: bytes`.
12. `DELETE /api/meetings/:id` -> deleted meeting, recording, segments, and ChromaDB vectors cleanly.

## 4. Frontend Production Build

Command:
```powershell
cd frontend; npm run build
```
Result: **Succeeded** (`vite build` transformed 2,098 modules in 9.11s cleanly).
