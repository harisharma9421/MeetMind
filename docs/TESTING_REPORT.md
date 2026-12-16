# MeetMind 2.0 — Automated Testing & Verification Report

## 1. Python Test Suite (`ai-service/tests`, `datasets/tests`, `evaluation/tests`, `training/tests`)

Command:
```powershell
.\ai-service\.venv\Scripts\python.exe -m pytest -v ai-service\tests datasets\tests evaluation\tests training\tests
```

Results (**26/26 passed**, `0` warnings):
- `ai-service/tests/test_api_contracts.py` (3 tests):
  - `/health` verifies `mediaDecoder.ready === True`, `pyav === True`, `systemFfmpegRequired === False`, and all 8 media formats.
  - `/ai/evaluate` enforces `x-internal-key` (`401` when missing/invalid) and runs `action_extraction` evaluation returning `precision`, `recall`, `f1`.
  - `/ai/transcribe/stream` streams real NDJSON `progress` and `result` events cleanly.
- `ai-service/tests/test_audio_decoder.py` (9 tests):
  - Verifies zero system FFmpeg executable requirement, WAV stereo-to-mono float32 normalization, parameterized PyAV decoding across `.mp3`, `.mp4`, `.m4a`, `.webm` (Opus), `.ogg` (Opus), `.flac`, and invalid/empty/video-only file rejection.
- `ai-service/tests/test_whisper_and_diarization.py` (5 tests):
  - Array-based Whisper decoding without FFmpeg subprocesses, diarization speaker turn alignment, `ModelManager` singleton reuse & quality modes (`fast`, `balanced`, `high_accuracy`), `FasterWhisper` streaming generator progress callbacks, and `TransformersEngine` clean `generate_kwargs` without `chunk_length_s`.
- `datasets/tests/test_dataset_pipeline.py` (2 tests): dataset config schema and group-level leakage-free split/stats.
- `evaluation/tests/test_evaluation_metrics.py` (5 tests): WER/CER, DER, ROUGE, Precision/Recall/F1, RAG Recall@K/MRR.
- `training/tests/test_training_scripts.py` (2 tests): zero train/test overlap & LoRA config generation.

## 2. Node.js Backend Tests (`backend/tests`)

Command:
```powershell
cd backend; npm test
```

Results (**15/15 passed**, `0` failed):
- `evaluation_and_datasets.test.js` (3 tests), `jobs_and_upload.test.js` (4 tests, including SSE telemetry cache & local async runner), `migrations.test.js` (2 tests), `rbac.test.js` (4 tests), `subtitle.test.js` (2 tests).

## 3. Live End-to-End Streaming Integration Test

Verified against PostgreSQL (`5432`), Express (`5009`), FastAPI (`8009`), PyAV decoder, Faster-Whisper INT8 (`base` and `tiny`), Silero VAD, and acoustic speaker diarization:
- **8m 18s (`498.81s`) MP4 offline benchmark (`evaluation/results/faster_whisper_profile.json`)**:
  - PyAV decode: `6.066s` (`86.47 MB` RSS)
  - Faster-Whisper `tiny` INT8: `95.26s` (`RTF 0.1910`, `108.69 MB`, `96` segments)
  - Faster-Whisper `base` INT8: `223.70s` (`RTF 0.4485`, `101.75 MB`, `58` segments)
  - Acoustic diarization: `13.89s` (`130.0 MB`, `2` speakers, `140` turns)
- **Live E2E SSE Streaming (`balanced` mode, `45s` WAV from the `8m 18s` MP4)**:
  - Live SSE emitted incremental percentages `[5, 14, 71]` and live partial transcript segments.
  - Transcript (`10` segments, `language: "en"`) became available at `transcript_ready` in **`22.6s`** before diarization finished.
  - Separated diarization completed **`+3.8s`** later (`26.4s` total, `2` speakers aligned).
  - Independent `POST /api/meetings/:id/diarize` returned `202`, SRT (`40` lines) & WebVTT (`WEBVTT`) exported cleanly, and FastAPI logged **0** deprecation/404 warnings.

## 4. Frontend Production Build

Command:
```powershell
cd frontend; npm run build
```
Result: **Succeeded** (`vite build` transformed `2,098` modules -> `dist/assets/index-CHm3eNR6.js`, `862.76 kB`).
