"""Optimized Faster-Whisper (CTranslate2) transcription engine with streaming progress."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np

from app.config import settings
from app.services.model_manager import model_manager
from app.services.transcription_engine import (
    FASTER_WHISPER_REPOS,
    ProgressCallback,
    ResolvedTranscriptionOptions,
)

logger = logging.getLogger("meetmind.faster_whisper")


def _current_rss_mb() -> float | None:
    try:
        import psutil
        return round(psutil.Process().memory_info().rss / (1024 ** 2), 2)
    except Exception:
        return None


def _load_faster_whisper_model(
    model_key: str,
    repo_id: str,
    device: str,
    compute_type: str,
    cpu_threads: int,
    num_workers: int,
    disk_cached: bool,
):
    from faster_whisper import WhisperModel

    model_arg = model_key if (model_key in FASTER_WHISPER_REPOS or Path(model_key).exists()) else repo_id
    kwargs: dict[str, Any] = {
        "device": device,
        "compute_type": compute_type,
        "num_workers": num_workers,
        "local_files_only": disk_cached,
    }
    if device == "cpu":
        kwargs["cpu_threads"] = cpu_threads
    if settings.model_cache_dir:
        kwargs["download_root"] = settings.model_cache_dir
    return WhisperModel(model_arg, **kwargs)


def transcribe_with_faster_whisper(
    samples: np.ndarray,
    duration_seconds: float,
    options: ResolvedTranscriptionOptions,
    progress_cb: ProgressCallback | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Run CTranslate2 Faster-Whisper on pre-decoded 16 kHz mono float32 samples."""
    repo_id = FASTER_WHISPER_REPOS.get(options.model_key, options.model_key)
    cache_key = f"faster_whisper:{options.model_key}:{options.device}:{options.compute_type}"

    def _emit(payload: dict[str, Any]) -> None:
        if progress_cb:
            progress_cb({
                "engine": "faster_whisper",
                "model": options.model_key,
                "device": active_device,
                "computeType": active_compute_type,
                "audioDurationSeconds": round(duration_seconds, 2),
                **payload,
            })

    active_device = options.device
    active_compute_type = options.compute_type

    def _loader(disk_cached: bool):
        return _load_faster_whisper_model(
            model_key=options.model_key,
            repo_id=repo_id,
            device=active_device,
            compute_type=active_compute_type,
            cpu_threads=options.cpu_threads,
            num_workers=options.num_workers,
            disk_cached=disk_cached,
        )

    try:
        model, load_seconds, was_ram_cached = model_manager.get_or_load(
            cache_key=cache_key,
            repo_id=repo_id,
            loader=_loader,
            progress_cb=_emit,
        )
    except Exception as exc:
        if active_device != "cpu":
            logger.warning("CUDA Faster-Whisper load failed (%s); falling back to CPU INT8", exc)
            active_device = "cpu"
            active_compute_type = "int8"
            fallback_key = f"faster_whisper:{options.model_key}:cpu:int8"
            model, load_seconds, was_ram_cached = model_manager.get_or_load(
                cache_key=fallback_key,
                repo_id=repo_id,
                loader=lambda disk_cached: _load_faster_whisper_model(
                    model_key=options.model_key,
                    repo_id=repo_id,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=options.cpu_threads,
                    num_workers=options.num_workers,
                    disk_cached=disk_cached,
                ),
                progress_cb=_emit,
            )
        else:
            raise

    vad_parameters = (
        {
            "threshold": settings.whisper_vad_threshold,
            "min_speech_duration_ms": settings.whisper_vad_min_speech_ms,
            "min_silence_duration_ms": settings.whisper_vad_min_silence_ms,
            "speech_pad_ms": settings.whisper_vad_speech_pad_ms,
        }
        if options.vad_enabled
        else None
    )

    transcribe_kwargs: dict[str, Any] = {
        "beam_size": options.beam_size,
        "vad_filter": options.vad_enabled,
        "word_timestamps": options.word_timestamps,
        "task": options.task,
        "language": options.language,
    }
    if vad_parameters is not None:
        transcribe_kwargs["vad_parameters"] = vad_parameters

    _emit({
        "stage": "transcribing_audio",
        "progress": 5,
        "processedSeconds": 0.0,
        "totalSeconds": round(duration_seconds, 2),
        "elapsedSeconds": 0.0,
        "etaSeconds": None,
        "indeterminate": False,
        "message": f"Transcribing with Faster-Whisper ({options.model_key}, {active_device.upper()} {active_compute_type})",
    })

    def _run_transcribe(whisper_model):
        return whisper_model.transcribe(samples, **transcribe_kwargs)

    t_infer = time.perf_counter()
    try:
        segments_iter, info = _run_transcribe(model)
        segments: list[dict[str, Any]] = []
        text_parts: list[str] = []
        detected_language = options.language or getattr(info, "language", None) or "unknown"
        language_prob = getattr(info, "language_probability", None)
        last_emit_time = t_infer

        for seg in segments_iter:
            if cancel_check and cancel_check():
                return {
                    "cancelled": True,
                    "transcript": " ".join(text_parts).strip(),
                    "segments": segments,
                    "language": detected_language,
                    "durationSeconds": round(duration_seconds, 3),
                }

            seg_text = str(getattr(seg, "text", "") or "").strip()
            if not seg_text:
                continue

            start_s = max(0.0, float(getattr(seg, "start", 0.0)))
            end_s = max(start_s + 0.05, float(getattr(seg, "end", start_s + 0.5)))
            if duration_seconds > 0 and end_s > duration_seconds:
                end_s = min(end_s, round(duration_seconds, 3))
                if end_s <= start_s:
                    start_s = max(0.0, end_s - 0.05)

            seg_obj: dict[str, Any] = {
                "segmentIndex": len(segments),
                "startTime": round(start_s, 3),
                "endTime": round(end_s, 3),
                "text": seg_text,
                "language": detected_language,
            }
            words = getattr(seg, "words", None)
            if options.word_timestamps and words:
                seg_obj["words"] = [
                    {
                        "word": w.word,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                        "probability": round(float(w.probability), 4),
                    }
                    for w in words
                ]

            segments.append(seg_obj)
            text_parts.append(seg_text)

            now = time.perf_counter()
            if (now - last_emit_time) >= 0.75 or len(segments) == 1:
                last_emit_time = now
                elapsed = round(now - t_infer, 2)
                processed = min(duration_seconds, end_s) if duration_seconds > 0 else end_s
                pct = min(94, max(5, int((processed / max(duration_seconds, 1.0)) * 90) + 4))
                eta = None
                if processed >= max(4.0, duration_seconds * 0.06) and elapsed >= 2.0 and duration_seconds > processed:
                    rate = processed / elapsed
                    if rate > 0.02:
                        eta = round((duration_seconds - processed) / rate, 1)

                _emit({
                    "stage": "transcribing_audio",
                    "progress": pct,
                    "processedSeconds": round(processed, 1),
                    "totalSeconds": round(duration_seconds, 1),
                    "elapsedSeconds": elapsed,
                    "etaSeconds": eta,
                    "indeterminate": False,
                    "segmentCount": len(segments),
                    "segment": seg_obj,
                    "message": f"Transcribing audio ({round(processed)}s / {round(duration_seconds)}s)",
                })
    except Exception as exc:
        if active_device != "cpu":
            logger.warning("CUDA inference failed mid-run (%s); retrying cleanly on CPU INT8", exc)
            active_device = "cpu"
            active_compute_type = "int8"
            fallback_key = f"faster_whisper:{options.model_key}:cpu:int8"
            cpu_model, load_seconds, was_ram_cached = model_manager.get_or_load(
                cache_key=fallback_key,
                repo_id=repo_id,
                loader=lambda disk_cached: _load_faster_whisper_model(
                    model_key=options.model_key,
                    repo_id=repo_id,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=options.cpu_threads,
                    num_workers=options.num_workers,
                    disk_cached=disk_cached,
                ),
                progress_cb=_emit,
            )
            return transcribe_with_faster_whisper(
                samples=samples,
                duration_seconds=duration_seconds,
                options=ResolvedTranscriptionOptions(
                    engine="faster_whisper",
                    quality_mode=options.quality_mode,
                    model_key=options.model_key,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=options.cpu_threads,
                    num_workers=options.num_workers,
                    beam_size=options.beam_size,
                    vad_enabled=options.vad_enabled,
                    word_timestamps=options.word_timestamps,
                    language=options.language,
                    task=options.task,
                ),
                progress_cb=progress_cb,
                cancel_check=cancel_check,
            )
        raise

    infer_seconds = round(time.perf_counter() - t_infer, 3)
    rtf = round(infer_seconds / max(duration_seconds, 0.001), 4)
    full_text = " ".join(text_parts).strip()
    rss_mb = _current_rss_mb()

    perf = {
        "engine": "faster_whisper",
        "model": options.model_key,
        "device": active_device,
        "computeType": active_compute_type,
        "audioDurationSeconds": round(duration_seconds, 2),
        "inferenceSeconds": infer_seconds,
        "modelLoadSeconds": load_seconds,
        "wasRamCached": was_ram_cached,
        "realTimeFactor": rtf,
        "segmentCount": len(segments),
        "rssMb": rss_mb,
        "language": detected_language,
    }
    model_manager.record_recent_performance(perf)

    return {
        "cancelled": False,
        "transcript": full_text,
        "segments": segments,
        "language": detected_language,
        "languageProbability": round(float(language_prob), 4) if language_prob is not None else None,
        "durationSeconds": round(duration_seconds, 3),
        "model": options.model_key,
        "engine": "faster_whisper",
        "device": active_device,
        "computeType": active_compute_type,
        "qualityMode": options.quality_mode,
        "vadEnabled": options.vad_enabled,
        "performance": perf,
    }
