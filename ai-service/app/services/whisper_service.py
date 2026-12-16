"""Whisper transcription orchestrator supporting Faster-Whisper (default) and Transformers fallback.

System FFmpeg executables are never invoked. Audio/video files are decoded into
16 kHz mono float32 NumPy arrays by app.services.audio_decoder and cached via ModelManager.
"""

from __future__ import annotations

import importlib.util
import time
from typing import Any, Callable

from app.config import settings
from app.errors import ServiceError
from app.services.audio_decoder import decode_audio_with_metadata
from app.services.faster_whisper_engine import transcribe_with_faster_whisper
from app.services.model_manager import model_manager
from app.services.transcription_engine import (
    FASTER_WHISPER_REPOS,
    MODEL_ALIASES,
    QUALITY_MODES,
    TRANSFORMERS_MODEL_IDS,
    ProgressCallback,
    ResolvedTranscriptionOptions,
    inspect_hardware,
    normalize_model_key,
    resolve_inference_target,
)
from app.services.transformers_engine import (
    _load_transformers_pipeline,
    _normalize_tf_segments,
    transcribe_with_transformers,
)

ALLOWED_WHISPER_MODELS = set(MODEL_ALIASES.keys()) | set(FASTER_WHISPER_REPOS.keys()) | set(TRANSFORMERS_MODEL_IDS.values())


def resolve_transcription_options(
    *,
    quality_mode: str | None = None,
    model_name: str | None = None,
    engine: str | None = None,
    language: str | None = None,
    word_timestamps: bool | None = None,
    task: str | None = None,
) -> ResolvedTranscriptionOptions:
    mode_key = (quality_mode or "balanced").strip().lower()
    if mode_key not in QUALITY_MODES:
        mode_key = "balanced"
    preset = QUALITY_MODES[mode_key]

    selected_engine = (engine or settings.transcription_engine or "faster_whisper").strip().lower()
    if selected_engine not in {"faster_whisper", "transformers"}:
        selected_engine = "faster_whisper"

    if model_name and model_name.strip():
        model_key = normalize_model_key(model_name)
    elif quality_mode and quality_mode.strip().lower() in QUALITY_MODES:
        model_key = preset["model"]
    else:
        model_key = normalize_model_key(settings.whisper_model)

    hw = inspect_hardware()
    device, compute_type = resolve_inference_target(
        settings.whisper_device,
        settings.whisper_compute_type,
        hw,
    )
    if selected_engine == "transformers":
        device = "cuda" if hw.get("torchCudaAvailable") and settings.whisper_device != "cpu" else "cpu"
        compute_type = "float16" if device == "cuda" else "float32"

    beam_size = int(preset["beam_size"]) if quality_mode else max(1, settings.whisper_beam_size)
    vad_enabled = bool(preset["vad_enabled"]) if quality_mode else bool(settings.whisper_vad_enabled)
    use_word_ts = (
        bool(word_timestamps)
        if word_timestamps is not None
        else (bool(preset["word_timestamps"]) if quality_mode else bool(settings.whisper_word_timestamps))
    )

    cpu_threads = settings.whisper_cpu_threads
    if cpu_threads <= 0:
        cpu_threads = hw.get("recommendedCpuThreads", 4)

    return ResolvedTranscriptionOptions(
        engine=selected_engine,
        quality_mode=mode_key,
        model_key=model_key,
        device=device,
        compute_type=compute_type,
        cpu_threads=max(1, cpu_threads),
        num_workers=max(1, settings.whisper_num_workers),
        beam_size=max(1, beam_size),
        vad_enabled=vad_enabled,
        word_timestamps=use_word_ts,
        language=(language or "").strip() or None,
        task=(task or "transcribe").strip().lower() or "transcribe",
    )


def _default_get_pipeline(model_name: str | None = None):
    """Compatibility wrapper returning cached Transformers pipeline when requested."""
    key = normalize_model_key(model_name or settings.whisper_model)
    hw = inspect_hardware()
    device = "cuda" if hw.get("torchCudaAvailable") and settings.whisper_device != "cpu" else "cpu"
    from app.services.transcription_engine import to_transformers_model_id

    tf_id = to_transformers_model_id(key)
    cache_key = f"transformers:{key}:{device}:float32"
    pipe, _, _ = model_manager.get_or_load(
        cache_key=cache_key,
        repo_id=tf_id,
        loader=lambda disk_cached: _load_transformers_pipeline(tf_id, device, disk_cached),
    )
    return pipe


# Preserved symbol so existing unit tests patching app.services.whisper_service.get_pipeline keep working.
get_pipeline = _default_get_pipeline
_normalize_segments = _normalize_tf_segments


def _run_pipeline_on_array(
    pipe: Any,
    samples,
    sample_rate: int,
    language: str | None = None,
    return_timestamps: bool | str = True,
) -> dict:
    payload = {"array": samples, "sampling_rate": sample_rate}
    kwargs: dict[str, Any] = {"return_timestamps": return_timestamps}
    if language:
        kwargs["generate_kwargs"] = {"language": language, "task": "transcribe"}
    try:
        return pipe(payload, **kwargs)
    except TypeError:
        kwargs.pop("generate_kwargs", None)
        return pipe(payload, return_timestamps=bool(return_timestamps))


def whisper_runtime_status() -> dict[str, Any]:
    fw_ok = importlib.util.find_spec("faster_whisper") is not None
    tf_ok = importlib.util.find_spec("transformers") is not None
    snapshot = model_manager.status_snapshot()
    return {
        "available": fw_ok or tf_ok,
        "fasterWhisperAvailable": fw_ok,
        "transformersAvailable": tf_ok,
        "engine": snapshot["engine"],
        "defaultModel": snapshot["defaultModel"],
        "repoId": snapshot["repoId"],
        "modelState": snapshot["modelState"],
        "loadedModels": snapshot["loadedModels"],
        "device": snapshot["device"],
        "computeType": snapshot["computeType"],
        "cpuThreads": snapshot["cpuThreads"],
        "vadEnabled": snapshot["vadEnabled"],
        "beamSize": snapshot["beamSize"],
        "hardware": snapshot["hardware"],
        "recentPerformance": snapshot["recentPerformance"],
        "qualityModes": QUALITY_MODES,
        "supportedModels": sorted(ALLOWED_WHISPER_MODELS),
    }


def preload_default_model() -> None:
    """Optional startup preload when WHISPER_PRELOAD_MODEL=true."""
    opts = resolve_transcription_options()
    if opts.engine != "faster_whisper":
        return
    repo_id = FASTER_WHISPER_REPOS.get(opts.model_key, opts.model_key)
    cache_key = f"faster_whisper:{opts.model_key}:{opts.device}:{opts.compute_type}"
    from app.services.faster_whisper_engine import _load_faster_whisper_model

    model_manager.get_or_load(
        cache_key=cache_key,
        repo_id=repo_id,
        loader=lambda disk_cached: _load_faster_whisper_model(
            model_key=opts.model_key,
            repo_id=repo_id,
            device=opts.device,
            compute_type=opts.compute_type,
            cpu_threads=opts.cpu_threads,
            num_workers=opts.num_workers,
            disk_cached=disk_cached,
        ),
    )


def transcribe_audio_detailed(
    source_path: str,
    model_name: str | None = None,
    language: str | None = None,
    word_timestamps: bool | None = None,
    quality_mode: str | None = None,
    engine: str | None = None,
    task: str | None = None,
    progress_cb: ProgressCallback | None = None,
    cancel_check: Callable[[], bool] | None = None,
    include_samples: bool = True,
) -> dict[str, Any]:
    """Decode media once via PyAV/SciPy and run configured Whisper transcription engine."""
    if progress_cb:
        progress_cb({
            "stage": "decoding_audio",
            "progress": 3,
            "indeterminate": True,
            "message": "Decoding audio stream with PyAV/SciPy",
        })

    decode_start = time.perf_counter()
    decoded = decode_audio_with_metadata(source_path)
    decode_latency_ms = round((time.perf_counter() - decode_start) * 1000.0, 2)

    options = resolve_transcription_options(
        quality_mode=quality_mode,
        model_name=model_name,
        engine=engine,
        language=language,
        word_timestamps=word_timestamps,
        task=task,
    )

    # Allow unit tests that mock whisper_service.get_pipeline to intercept cleanly
    if get_pipeline is not _default_get_pipeline:
        pipe = get_pipeline(model_name or options.model_key)
        t_infer = time.perf_counter()
        raw_result = _run_pipeline_on_array(
            pipe,
            decoded.samples,
            decoded.sample_rate,
            language=options.language,
            return_timestamps="word" if options.word_timestamps else True,
        )
        infer_latency_ms = round((time.perf_counter() - t_infer) * 1000.0, 2)
        detected_lang = options.language or (raw_result.get("language") if isinstance(raw_result, dict) else None)
        text, segments = _normalize_tf_segments(raw_result, decoded.duration_seconds, detected_lang)
        out = {
            "cancelled": False,
            "transcript": text,
            "segments": segments,
            "language": detected_lang,
            "model": options.model_key,
            "engine": "transformers",
            "device": "cpu",
            "computeType": "float32",
            "qualityMode": options.quality_mode,
            "durationSeconds": round(decoded.duration_seconds, 3),
            "sampleRate": decoded.sample_rate,
            "originalSampleRate": decoded.original_sample_rate,
            "channels": decoded.channels,
            "codec": decoded.codec,
            "format": decoded.format_name,
            "decoder": decoded.decoder,
            "decodeLatencyMs": decode_latency_ms,
            "inferenceLatencyMs": infer_latency_ms,
        }
        if include_samples:
            out["decodedSamples"] = decoded.samples
        return out

    if options.engine == "transformers":
        res = transcribe_with_transformers(
            decoded.samples,
            decoded.duration_seconds,
            options,
            progress_cb=progress_cb,
        )
    else:
        try:
            res = transcribe_with_faster_whisper(
                decoded.samples,
                decoded.duration_seconds,
                options,
                progress_cb=progress_cb,
                cancel_check=cancel_check,
            )
        except ImportError:
            # Clean fallback if faster_whisper is unavailable in a minimal test env
            res = transcribe_with_transformers(
                decoded.samples,
                decoded.duration_seconds,
                options,
                progress_cb=progress_cb,
            )

    infer_latency_ms = round((res.get("performance", {}).get("inferenceSeconds", 0.0)) * 1000.0, 2)
    out = {
        **res,
        "sampleRate": decoded.sample_rate,
        "originalSampleRate": decoded.original_sample_rate,
        "channels": decoded.channels,
        "codec": decoded.codec,
        "format": decoded.format_name,
        "decoder": decoded.decoder,
        "decodeLatencyMs": decode_latency_ms,
        "inferenceLatencyMs": infer_latency_ms,
    }
    if include_samples:
        out["decodedSamples"] = decoded.samples
    return out


def transcribe_file(source_path: str) -> str:
    """Compatibility helper returning plain transcript text."""
    result = transcribe_audio_detailed(source_path, include_samples=False)
    return result["transcript"]
