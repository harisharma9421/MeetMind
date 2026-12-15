"""Whisper speech-to-text service powered by Hugging Face Transformers + PyAV/SciPy decoder.

System FFmpeg executables are never invoked. Audio/video files are decoded into
16 kHz mono float32 NumPy arrays by app.services.audio_decoder and passed directly
to the Transformers ASR pipeline.
"""

from __future__ import annotations

import threading
import time
from typing import Any

import numpy as np

from app.config import settings
from app.errors import ServiceError
from app.services.audio_decoder import decode_audio_with_metadata

_pipeline_cache: dict[str, Any] = {}
_pipeline_lock = threading.Lock()

ALLOWED_WHISPER_MODELS = {
    "openai/whisper-tiny",
    "openai/whisper-base",
    "openai/whisper-small",
    "openai/whisper-medium",
    "openai/whisper-large-v3",
    "openai/whisper-large-v3-turbo",
}


def _resolve_device() -> tuple[int | str, str]:
    try:
        import torch
        cuda_ok = bool(torch.cuda.is_available())
    except Exception:
        cuda_ok = False

    pref = (settings.whisper_device or "auto").lower()
    if pref == "cpu" or not cuda_ok:
        return -1, "cpu"
    return 0, "cuda"


def whisper_runtime_status() -> dict:
    try:
        import transformers  # noqa: F401
        transformers_ok = True
    except Exception:
        transformers_ok = False

    device_id, device_label = _resolve_device()
    return {
        "available": transformers_ok,
        "defaultModel": settings.whisper_model,
        "loadedModels": list(_pipeline_cache.keys()),
        "device": device_label,
        "deviceId": device_id,
        "supportedModels": sorted(ALLOWED_WHISPER_MODELS),
    }


def get_pipeline(model_name: str | None = None):
    """Load and cache a Hugging Face Whisper ASR pipeline."""
    selected = (model_name or settings.whisper_model).strip() or settings.whisper_model
    if selected in _pipeline_cache:
        return _pipeline_cache[selected]

    with _pipeline_lock:
        if selected in _pipeline_cache:
            return _pipeline_cache[selected]
        try:
            from transformers import pipeline
        except ImportError as exc:
            raise ServiceError(
                "Transformers is not installed. Run: pip install -r requirements.txt",
                503,
            ) from exc

        device_id, _ = _resolve_device()
        try:
            asr_pipe = pipeline(
                "automatic-speech-recognition",
                model=selected,
                device=device_id,
            )
        except Exception as exc:
            raise ServiceError(f"Could not load Whisper model '{selected}': {exc}", 503) from exc

        _pipeline_cache[selected] = asr_pipe
        return asr_pipe


def _normalize_segments(raw_result: Any, duration_seconds: float, language: str | None) -> tuple[str, list[dict]]:
    if isinstance(raw_result, str):
        text = raw_result.strip()
        segments = (
            [{
                "segmentIndex": 0,
                "startTime": 0.0,
                "endTime": round(max(duration_seconds, 0.1), 3),
                "text": text,
                "language": language,
            }]
            if text
            else []
        )
        return text, segments

    if not isinstance(raw_result, dict):
        return "", []

    full_text = str(raw_result.get("text") or "").strip()
    chunks = raw_result.get("chunks") or []
    segments: list[dict] = []
    last_end = 0.0

    for chunk in chunks:
        if not isinstance(chunk, dict):
            continue
        seg_text = str(chunk.get("text") or "").strip()
        if not seg_text:
            continue
        ts = chunk.get("timestamp") or (last_end, duration_seconds)
        start_val = ts[0] if isinstance(ts, (list, tuple)) and len(ts) > 0 and ts[0] is not None else last_end
        end_val = ts[1] if isinstance(ts, (list, tuple)) and len(ts) > 1 and ts[1] is not None else max(start_val + 0.5, duration_seconds)

        start_s = max(0.0, float(start_val))
        end_s = max(start_s + 0.05, float(end_val))
        if end_s > duration_seconds > 0:
            end_s = min(end_s, round(duration_seconds, 3))
            if end_s <= start_s:
                start_s = max(0.0, end_s - 0.05)

        last_end = end_s
        segments.append({
            "segmentIndex": len(segments),
            "startTime": round(start_s, 3),
            "endTime": round(end_s, 3),
            "text": seg_text,
            "language": language,
        })

    if not segments and full_text:
        segments.append({
            "segmentIndex": 0,
            "startTime": 0.0,
            "endTime": round(max(duration_seconds, 0.1), 3),
            "text": full_text,
            "language": language,
        })

    if not full_text and segments:
        full_text = " ".join(seg["text"] for seg in segments).strip()

    return full_text, segments


def _run_pipeline_on_array(
    pipe: Any,
    samples: np.ndarray,
    sample_rate: int,
    language: str | None = None,
    return_timestamps: bool | str = True,
) -> dict:
    payload = {"array": samples, "sampling_rate": sample_rate}
    kwargs: dict[str, Any] = {
        "return_timestamps": return_timestamps,
        "chunk_length_s": settings.whisper_chunk_length_s,
        "stride_length_s": settings.whisper_stride_length_s,
    }
    if language:
        kwargs["generate_kwargs"] = {"language": language, "task": "transcribe"}

    try:
        return pipe(payload, **kwargs)
    except TypeError:
        kwargs.pop("chunk_length_s", None)
        kwargs.pop("stride_length_s", None)
        try:
            return pipe(payload, **kwargs)
        except TypeError:
            kwargs.pop("generate_kwargs", None)
            return pipe(payload, return_timestamps=bool(return_timestamps))


def transcribe_audio_detailed(
    source_path: str,
    model_name: str | None = None,
    language: str | None = None,
    word_timestamps: bool = False,
) -> dict:
    """Decode media without system FFmpeg and run array-based Whisper inference."""
    decode_start = time.perf_counter()
    decoded = decode_audio_with_metadata(source_path)
    decode_latency_ms = round((time.perf_counter() - decode_start) * 1000.0, 2)

    selected_model = (model_name or settings.whisper_model).strip() or settings.whisper_model
    pipe = get_pipeline(selected_model)

    infer_start = time.perf_counter()
    ts_mode: bool | str = "word" if word_timestamps else True
    try:
        raw_result = _run_pipeline_on_array(
            pipe,
            decoded.samples,
            decoded.sample_rate,
            language=language,
            return_timestamps=ts_mode,
        )
    except Exception as exc:
        if word_timestamps:
            raw_result = _run_pipeline_on_array(
                pipe,
                decoded.samples,
                decoded.sample_rate,
                language=language,
                return_timestamps=True,
            )
        else:
            raise ServiceError(f"Whisper transcription failed: {exc}", 502) from exc

    infer_latency_ms = round((time.perf_counter() - infer_start) * 1000.0, 2)
    detected_lang = language or None
    if isinstance(raw_result, dict) and raw_result.get("language"):
        detected_lang = str(raw_result["language"])

    transcript_text, segments = _normalize_segments(raw_result, decoded.duration_seconds, detected_lang)

    return {
        "transcript": transcript_text,
        "segments": segments,
        "language": detected_lang,
        "model": selected_model,
        "durationSeconds": round(decoded.duration_seconds, 3),
        "sampleRate": decoded.sample_rate,
        "originalSampleRate": decoded.original_sample_rate,
        "channels": decoded.channels,
        "codec": decoded.codec,
        "format": decoded.format_name,
        "decoder": decoded.decoder,
        "decodeLatencyMs": decode_latency_ms,
        "inferenceLatencyMs": infer_latency_ms,
        "decodedSamples": decoded.samples,
    }


def transcribe_file(source_path: str) -> str:
    """Compatibility helper returning plain transcript text."""
    result = transcribe_audio_detailed(source_path)
    return result["transcript"]
