# MeetMind 2.0 — Transcription & Synchronization Architecture

## Array-Based Whisper Pipeline (`ai-service/app/services/whisper_service.py`)

Instead of passing file paths to `transformers.pipeline(...)` (which invokes external `ffmpeg`), MeetMind decodes uploaded media into an in-memory 16 kHz mono `float32` NumPy array using `audio_decoder.decode_audio_with_metadata()` and executes:

```python
asr_pipe({"array": decoded.samples, "sampling_rate": 16000}, return_timestamps=ts_mode, chunk_length_s=30, stride_length_s=5)
```

- **Configurable Models**: Supports `openai/whisper-tiny`, `openai/whisper-base` (CPU default), `openai/whisper-small`, `openai/whisper-medium`, `openai/whisper-large-v3`, and `openai/whisper-large-v3-turbo`.
- **Device Selection**: `WHISPER_DEVICE=auto` selects CUDA GPU when `torch.cuda.is_available()` is true, and falls back cleanly to CPU otherwise.
- **Multilingual Support**: Supports auto-detection or explicit language hints (`en`, `hi`, `mr`, `es`, `fr`, `de`, etc.).

## Segment Storage & Exports

- **PostgreSQL Schema**: Segments are stored chronologically in `transcript_segments` (`segment_index`, `speaker_id`, `start_ms`, `end_ms`, `text`, `language`, `edited_by_user`) alongside synchronized plain-text `transcripts`.
- **Authenticated Playback Sync (`MeetingDetailPage.jsx`)**: Fetches media through `GET /api/meetings/:id/media` (`Authorization: Bearer`, `Accept-Ranges: bytes`), binds playback time to highlight the active segment, supports click-to-seek, playback speed (`0.75x`–`2x`), search, speaker filter, and inline segment text editing (`PUT /api/meetings/:id/segments/:segmentId`).
- **Subtitle & Text Exports (`backend/services/subtitleService.js`)**: `GET /api/meetings/:id/transcript/export?format=srt|vtt|txt|json` produces spec-compliant UTF-8 **SRT** (comma milliseconds), **WebVTT** (`WEBVTT` header + dot milliseconds), **TXT**, and structured **JSON**.
