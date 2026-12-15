"""Whisper ASR benchmark runner measuring WER, CER, latency, and real-time factor."""

from __future__ import annotations

import json
import tracemalloc
from pathlib import Path

from metrics.asr_metrics import compute_asr_metrics

DATASETS_ROOT = Path(__file__).resolve().parents[2] / "datasets"


def run_transcription_benchmark(
    dataset_path: Path,
    model_name: str = "openai/whisper-base",
    language: str | None = None,
    max_samples: int = 5,
) -> dict:
    from app.services.whisper_service import transcribe_audio_detailed

    rows = [json.loads(l) for l in dataset_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    refs: list[str] = []
    hyps: list[str] = []
    decode_latencies: list[float] = []
    infer_latencies: list[float] = []
    durations: list[float] = []

    tracemalloc.start()
    for row in rows:
        if len(refs) >= max_samples:
            break
        rel_audio = row.get("audioPath")
        ref_text = str(row.get("text") or "").strip()
        if not rel_audio or not ref_text:
            continue
        audio_file = Path(rel_audio)
        if not audio_file.is_absolute():
            audio_file = DATASETS_ROOT / rel_audio
        if not audio_file.exists():
            continue

        result = transcribe_audio_detailed(
            str(audio_file),
            model_name=model_name,
            language=language or row.get("language"),
        )
        refs.append(ref_text)
        hyps.append(result["transcript"])
        decode_latencies.append(float(result.get("decodeLatencyMs", 0.0)))
        infer_latencies.append(float(result.get("inferenceLatencyMs", 0.0)))
        durations.append(float(result.get("durationSeconds", 0.0)))

    _, peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    if not refs:
        raise ValueError(f"No valid audio+transcript samples found in {dataset_path}")

    asr = compute_asr_metrics(refs, hyps)
    total_audio_s = sum(durations)
    total_infer_s = sum(infer_latencies) / 1000.0
    rtf = round(total_infer_s / total_audio_s, 4) if total_audio_s > 0 else 0.0

    return {
        "suiteName": "asr_transcription_benchmark",
        "evaluationType": "transcription",
        "datasetName": dataset_path.parent.parent.name if dataset_path.name == "records.jsonl" else dataset_path.stem,
        "modelName": model_name,
        "sampleCount": len(refs),
        "metrics": [
            {"name": "wer", "value": asr["wer"], "unit": "ratio"},
            {"name": "cer", "value": asr["cer"], "unit": "ratio"},
            {"name": "avg_decode_latency_ms", "value": round(sum(decode_latencies) / len(decode_latencies), 2), "unit": "ms"},
            {"name": "avg_inference_latency_ms", "value": round(sum(infer_latencies) / len(infer_latencies), 2), "unit": "ms"},
            {"name": "real_time_factor", "value": rtf, "unit": "ratio"},
            {"name": "peak_memory_mb", "value": round(peak_bytes / (1024 * 1024), 2), "unit": "MB"},
        ],
    }
