# MeetMind 2.0 — Media Processing & Centralized Decoder Architecture

## Overview

MeetMind processes uploaded and browser-recorded audio and video **without requiring a separately installed system `ffmpeg` or `ffprobe` executable on `PATH`**.

All media decoding runs inside the Python AI service via [`ai-service/app/services/audio_decoder.py`](../ai-service/app/services/audio_decoder.py):
- **WAV (`*.wav`)**: Decoded natively via `scipy.io.wavfile`.
- **Compressed audio & video containers (`mp3`, `mp4`, `m4a`, `webm`, `ogg`, `flac`, `aac`)**: Decoded in-memory using **PyAV (`av>=14.0.0`)**, whose prebuilt Python wheel bundles native libavcodec/libavformat/libswresample shared libraries directly inside the Python environment.

## Decoding Pipeline

1. **Extension, Non-Empty & Automatic Lossless Compression (>100 MB)** (`backend/middleware/upload.js`, `ai-service/app/services/media_compressor.py`):
   - Express verifies extension allowlist (`.wav`, `.mp3`, `.mp4`, `.m4a`, `.webm`, `.ogg`, `.flac`, `.aac`), raw staging limit (`MAX_RAW_UPLOAD_MB`, default `1024 MB`), and actual binary magic bytes via `file-type`.
   - Files `<= MAX_UPLOAD_MB` (`100 MB`) pass through untouched (`passthru`).
   - Files `> MAX_UPLOAD_MB` (`100 MB`) are streamed to `POST /ai/compress` and losslessly compressed via PyAV `libflac` without requiring system FFmpeg: Stage 1 strips video frames and preserves native audio rate (up to `48 kHz`) and mono/stereo channels (`lossless_flac_native`); if Stage 1 still exceeds `100 MB`, Stage 2 writes `16 kHz` mono lossless FLAC (`lossless_flac_16k_mono`) preserving full Whisper speech bandwidth with zero truncated words/timestamps. The oversized temporary upload is unlinked after swapping in the compressed `.flac` file.
2. **Stream Selection** (`decode_audio_with_metadata`):
   - Opens container with PyAV, inspects `container.streams.audio`, and rejects videos without an audio track (`400 Bad Request`).
   - Video streams are never decoded frame-by-frame.
3. **Resampling & Normalization**:
   - Uses `av.AudioResampler(format="flt", layout="mono", rate=16000)` with end-of-stream flushing (`resampler.resample(None)`).
   - Multi-channel WAV files are averaged to mono and resampled via `scipy.signal.resample_poly`.
   - Output is normalized to `float32` mono PCM in `[-1.0, 1.0]` at `16,000 Hz`.
4. **Resource Limits & Cleanup**:
   - Rejects recordings exceeding `MAX_AUDIO_DURATION_SECONDS` (default `7200s` = 2 hours).
   - Closes PyAV containers in `finally` blocks and deletes temporary upload files immediately.

## Verified Supported Formats

Every format listed below was tested end-to-end against `audio_decoder.decode_audio_with_metadata` with FFmpeg excluded from `PATH`:
- `WAV` (PCM int16 / stereo / 44.1 kHz & 48 kHz)
- `MP3`
- `MP4` (including real AAC video+audio extraction)
- `M4A`
- `WebM` (Opus — primary browser MediaRecorder output)
- `OGG` (Opus)
- `FLAC`
- `AAC`
