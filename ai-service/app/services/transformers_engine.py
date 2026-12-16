"""Optional Hugging Face Transformers Whisper fallback with clean generation config."""

from __future__ import annotations

import time
from typing import Any

import numpy as np

from app.config import settings
from app.services.model_manager import model_manager
from app.services.transcription_engine import (
    ProgressCallback,
    ResolvedTranscriptionOptions,
    to_transformers_model_id,
)


def _load_transformers_pipeline(transformer_id: str, device: str, disk_cached: bool):
    import torch
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

    use_cuda = device == "cuda" and torch.cuda.is_available()
    torch_dtype = torch.float16 if use_cuda else torch.float32
    device_index = 0 if use_cuda else -1

    model_kwargs: dict[str, Any] = {
        "dtype": torch_dtype,
        "low_cpu_mem_usage": True,
        "local_files_only": disk_cached,
    }
    if settings.model_cache_dir:
        model_kwargs["cache_dir"] = settings.model_cache_dir

    model = AutoModelForSpeechSeq2Seq.from_pretrained(transformer_id, **model_kwargs)
    # Remove deprecated legacy forced_decoder_ids cleanly instead of muting warnings.
    if getattr(model, "generation_config", None) is not None:
        model.generation_config.forced_decoder_ids = None
    if getattr(model, "config", None) is not None and hasattr(model.config, "forced_decoder_ids"):
        model.config.forced_decoder_ids = None

    proc_kwargs: dict[str, Any] = {"local_files_only": disk_cached}
    if settings.model_cache_dir:
        proc_kwargs["cache_dir"] = settings.model_cache_dir
    processor = AutoProcessor.from_pretrained(transformer_id, **proc_kwargs)

    return pipeline(
        "automatic-speech-recognition",
        model=model,
        tokenizer=processor.tokenizer,
        feature_extractor=processor.feature_extractor,
        device=device_index,
    )


def _normalize_tf_segments(
    raw_result: Any,
    duration_seconds: float,
    language: str | None,
) -> tuple[str, list[dict[str, Any]]]:
    if isinstance(raw_result, str):
        text = raw_result.strip()
        segs = (
            [{
                "segmentIndex": 0,
                "startTime": 0.0,
                "endTime": round(max(duration_seconds, 0.1), 3),
                "text": text,
                "language": language or "unknown",
            }]
            if text
            else []
        )
        return text, segs

    if not isinstance(raw_result, dict):
        return "", []

    full_text = str(raw_result.get("text") or "").strip()
    chunks = raw_result.get("chunks") or []
    segments: list[dict[str, Any]] = []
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
        if duration_seconds > 0 and end_s > duration_seconds:
            end_s = min(end_s, round(duration_seconds, 3))
            if end_s <= start_s:
                start_s = max(0.0, end_s - 0.05)

        last_end = end_s
        segments.append({
            "segmentIndex": len(segments),
            "startTime": round(start_s, 3),
            "endTime": round(end_s, 3),
            "text": seg_text,
            "language": language or "unknown",
        })

    if not segments and full_text:
        segments.append({
            "segmentIndex": 0,
            "startTime": 0.0,
            "endTime": round(max(duration_seconds, 0.1), 3),
            "text": full_text,
            "language": language or "unknown",
        })
    if not full_text and segments:
        full_text = " ".join(s["text"] for s in segments).strip()
    return full_text, segments


def transcribe_with_transformers(
    samples: np.ndarray,
    duration_seconds: float,
    options: ResolvedTranscriptionOptions,
    progress_cb: ProgressCallback | None = None,
) -> dict[str, Any]:
    """Run HF Transformers Whisper fallback without deprecated chunk_length_s or forced_decoder_ids."""
    transformer_id = to_transformers_model_id(options.model_key)
    cache_key = f"transformers:{options.model_key}:{options.device}:float32"

    def _emit(payload: dict[str, Any]) -> None:
        if progress_cb:
            progress_cb({
                "engine": "transformers",
                "model": options.model_key,
                "device": options.device,
                "computeType": "float16" if options.device == "cuda" else "float32",
                "audioDurationSeconds": round(duration_seconds, 2),
                **payload,
            })

    asr_pipe, load_seconds, was_ram_cached = model_manager.get_or_load(
        cache_key=cache_key,
        repo_id=transformer_id,
        loader=lambda disk_cached: _load_transformers_pipeline(transformer_id, options.device, disk_cached),
        progress_cb=_emit,
    )

    _emit({
        "stage": "transcribing_audio",
        "progress": 10,
        "indeterminate": True,
        "processedSeconds": 0.0,
        "totalSeconds": round(duration_seconds, 1),
        "elapsedSeconds": 0.0,
        "etaSeconds": None,
        "message": f"Transcribing with Transformers fallback ({options.model_key})",
    })

    generate_kwargs: dict[str, Any] = {"task": options.task}
    if options.language:
        generate_kwargs["language"] = options.language

    t_infer = time.perf_counter()
    raw = asr_pipe(
        {"array": samples, "sampling_rate": 16000},
        return_timestamps="word" if options.word_timestamps else True,
        generate_kwargs=generate_kwargs,
    )
    infer_seconds = round(time.perf_counter() - t_infer, 3)

    transcript, segments = _normalize_tf_segments(raw, duration_seconds, options.language)
    rtf = round(infer_seconds / max(duration_seconds, 0.001), 4)
    perf = {
        "engine": "transformers",
        "model": options.model_key,
        "device": options.device,
        "computeType": "float16" if options.device == "cuda" else "float32",
        "audioDurationSeconds": round(duration_seconds, 2),
        "inferenceSeconds": infer_seconds,
        "modelLoadSeconds": load_seconds,
        "wasRamCached": was_ram_cached,
        "realTimeFactor": rtf,
        "segmentCount": len(segments),
        "language": options.language or "auto",
    }
    model_manager.record_recent_performance(perf)

    return {
        "cancelled": False,
        "transcript": transcript,
        "segments": segments,
        "language": options.language or "auto",
        "durationSeconds": round(duration_seconds, 3),
        "model": options.model_key,
        "engine": "transformers",
        "device": options.device,
        "computeType": perf["computeType"],
        "qualityMode": options.quality_mode,
        "vadEnabled": False,
        "performance": perf,
    }
