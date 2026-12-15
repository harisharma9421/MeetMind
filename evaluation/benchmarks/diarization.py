"""Speaker diarization benchmark runner measuring DER, JER, attribution accuracy, and speaker count error."""

from __future__ import annotations

import json
import time
from pathlib import Path

from metrics.diarization_metrics import compute_der

DATASETS_ROOT = Path(__file__).resolve().parents[2] / "datasets"


def run_diarization_benchmark(
    dataset_path: Path,
    max_samples: int = 5,
) -> dict:
    from app.services.audio_decoder import decode_audio_with_metadata
    from app.services.diarization_service import diarize_audio

    rows = [json.loads(l) for l in dataset_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    grouped: dict[str, dict] = {}
    for row in rows:
        rel_audio = row.get("audioPath")
        if not rel_audio:
            continue
        key = str(row.get("sampleId") or row.get("groupId") or rel_audio)
        entry = grouped.setdefault(key, {"audioPath": rel_audio, "turns": []})
        if row.get("speakerTurns"):
            for t in row["speakerTurns"]:
                entry["turns"].append({
                    "speakerKey": str(t.get("speakerKey") or t.get("speaker")),
                    "startTime": float(t.get("startTime") if t.get("startTime") is not None else t["start"]),
                    "endTime": float(t.get("endTime") if t.get("endTime") is not None else t["end"]),
                })
        elif row.get("speakerId") is not None and row.get("beginTime") is not None and row.get("endTime") is not None:
            entry["turns"].append({
                "speakerKey": str(row["speakerId"]),
                "startTime": float(row["beginTime"]),
                "endTime": float(row["endTime"]),
            })

    ders: list[float] = []
    jers: list[float] = []
    accs: list[float] = []
    count_errors: list[int] = []
    latencies: list[float] = []
    mode_used = "acoustic-fallback"

    for entry in list(grouped.values())[:max_samples]:
        if not entry["turns"]:
            continue
        audio_file = Path(entry["audioPath"])
        if not audio_file.is_absolute():
            audio_file = DATASETS_ROOT / entry["audioPath"]
        if not audio_file.exists():
            continue

        decoded = decode_audio_with_metadata(str(audio_file))
        t0 = time.perf_counter()
        diar = diarize_audio(decoded.samples, decoded.sample_rate)
        latencies.append((time.perf_counter() - t0) * 1000.0)
        if diar.get("mode"):
            mode_used = diar["mode"]

        hyp_turns = [
            {
                "speakerKey": s.get("speakerKey") or s["speakerLabel"],
                "startTime": float(s["startTime"]),
                "endTime": float(s["endTime"]),
            }
            for s in diar.get("turns", [])
        ]
        res = compute_der(entry["turns"], hyp_turns, duration_seconds=decoded.duration_seconds)
        ders.append(res["der"])
        jers.append(res["jer"])
        accs.append(res["attributionAccuracy"])
        count_errors.append(res["speakerCountError"])

    if not ders:
        raise ValueError(
            f"No samples with verified reference speaker timing annotations found in {dataset_path}."
        )

    return {
        "suiteName": "speaker_diarization_benchmark",
        "evaluationType": "diarization",
        "datasetName": dataset_path.parent.name if dataset_path.name == "records.jsonl" else dataset_path.stem,
        "modelName": mode_used,
        "sampleCount": len(ders),
        "metrics": [
            {"name": "der", "value": round(sum(ders) / len(ders), 4), "unit": "ratio"},
            {"name": "jer", "value": round(sum(jers) / len(jers), 4), "unit": "ratio"},
            {"name": "speaker_attribution_accuracy", "value": round(sum(accs) / len(accs), 4), "unit": "ratio"},
            {"name": "avg_speaker_count_error", "value": round(sum(count_errors) / len(count_errors), 4), "unit": "speakers"},
            {"name": "avg_latency_ms", "value": round(sum(latencies) / len(latencies), 2), "unit": "ms"},
        ],
    }
