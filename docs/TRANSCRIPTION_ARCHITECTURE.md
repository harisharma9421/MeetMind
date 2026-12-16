# MeetMind 2.0 — Transcription & Synchronization Architecture

## Dual-Engine Array-Based Whisper Pipeline (`ai-service/app/services/`)

System FFmpeg executables are never invoked. Audio and video files are decoded in-memory once per job into `16 kHz` mono `float32` NumPy arrays by [`audio_decoder.py`](../ai-service/app/services/audio_decoder.py) (PyAV bundled `libav` + SciPy) and passed directly to the configured speech engine:

1. **Primary Engine — Faster-Whisper / CTranslate2 (`faster_whisper_engine.py`, default)**:
   - Uses INT8 quantization on CPU (`compute_type="int8"`, `cpu_threads=4`, `num_workers=1`) with Silero Voice Activity Detection (`vad_filter=True`) and `beam_size=1` in `fast`/`balanced` modes.
   - Automatically inspects hardware via [`transcription_engine.py`](../ai-service/app/services/transcription_engine.py) (`inspect_hardware()`, `resolve_inference_target()`), checks CUDA runtime availability (`cuBLAS` / PyTorch CUDA), and falls back transparently to CPU INT8 on load or runtime CUDA failure.
   - Streams lazy segments iteratively to `POST /ai/transcribe/stream` (NDJSON), emitting real `processedSeconds`, `totalSeconds`, `progress`, `elapsedSeconds`, `etaSeconds`, and live partial transcript segments.
2. **Optional Fallback Engine — Hugging Face Transformers (`transformers_engine.py`)**:
   - Retained behind `TRANSCRIPTION_ENGINE=transformers` without deprecated `chunk_length_s`, `stride_length_s`, or `forced_decoder_ids` conflicts (`generation_config.forced_decoder_ids = None`).
3. **Thread-Safe Model Lifecycle Cache (`model_manager.py`)**:
   - Loads each `(engine, model, device, compute_type)` once per process and checks `model.bin` / local HF cache (`local_files_only=True`) before loading to eliminate repeated Hugging Face Hub network probes (`404`/`200`).
   - Tracks states (`not_loaded`, `cached_on_disk`, `downloading`, `loading`, `ready`, `failed`), exposes `WHISPER_PRELOAD_MODEL=true` startup preloading, and retains last run telemetry (`realTimeFactor`, `inferenceSeconds`, `rssMb`).

## Configurable Quality Modes

| Mode | Model | Device / Precision | Beam | VAD | Word Timestamps | Default Diarization |
|---|---|---|---|---|---|---|
| `fast` | `tiny` | CPU `int8` | 1 | Enabled | Off | Off |
| `balanced` *(default)* | `base` | CPU `int8` | 1 | Enabled | Off | On (separated job) |
| `high_accuracy` | `small` | Auto `int8`/`float16` | 2 | Enabled | Enabled | On (separated job) |

Supports English (`en`), Hindi (`hi`), Marathi (`mr`), and multilingual auto-detection (`task="transcribe"` by default).

## Segment Storage & Exports

- **Immediate Persistence**: Transcript text and timestamped rows (`transcript_segments`: `segment_index`, `speaker_id`, `start_ms`, `end_ms`, `text`, `language`, `edited_by_user`) are committed to PostgreSQL and marked `'transcribed'` immediately when Whisper finishes — before optional diarization or ChromaDB indexing completes.
- **Authenticated Playback Sync (`MeetingDetailPage.jsx`)**: Fetches media through `GET /api/meetings/:id/media` (`Authorization: Bearer`, `Accept-Ranges: bytes`), binds playback time to highlight the active segment, supports click-to-seek, playback speed (`0.75x`–`2x`), search, speaker filter, and inline segment text editing.
- **Subtitle & Text Exports (`backend/services/subtitleService.js`)**: `GET /api/meetings/:id/transcript/export?format=srt|vtt|txt|json` produces spec-compliant UTF-8 **SRT**, **WebVTT**, **TXT**, and **JSON**.
