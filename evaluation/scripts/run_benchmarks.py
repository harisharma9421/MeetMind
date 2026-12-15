"""Reproducible AI benchmark runner for MeetMind.

Supports all 5 evaluation suites (`transcription`, `diarization`, `summarization`,
`action_extraction`, `rag`) using modular `evaluation/benchmarks/*` runners,
persists results to PostgreSQL (`evaluation_runs`, `evaluation_metrics`), and writes JSON/CSV.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import platform
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
AI_SERVICE_ROOT = REPO_ROOT / "ai-service"
EVAL_ROOT = REPO_ROOT / "evaluation"
DATASETS_ROOT = REPO_ROOT / "datasets"

for p in (str(EVAL_ROOT), str(AI_SERVICE_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from benchmarks.action_extraction import run_action_extraction_benchmark  # noqa: E402
from benchmarks.diarization import run_diarization_benchmark  # noqa: E402
from benchmarks.rag import run_rag_benchmark  # noqa: E402
from benchmarks.summarization import run_summarization_benchmark  # noqa: E402
from benchmarks.transcription import run_transcription_benchmark  # noqa: E402


def _hardware_info() -> dict:
    cuda = False
    try:
        import torch
        cuda = bool(torch.cuda.is_available())
    except Exception:
        pass
    return {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "cpuCount": os.cpu_count(),
        "cudaAvailable": cuda,
    }


def run_suite(
    suite: str,
    records_path: Path,
    max_samples: int = 10,
    use_groq: bool = False,
    model_name: str | None = None,
    language: str | None = None,
) -> dict:
    if suite == "transcription":
        return run_transcription_benchmark(
            records_path,
            model_name=model_name or "openai/whisper-base",
            language=language,
            max_samples=max_samples,
        )
    if suite == "diarization":
        return run_diarization_benchmark(records_path, max_samples=max_samples)
    if suite == "summarization":
        return run_summarization_benchmark(records_path, max_samples=max_samples, use_groq=use_groq)
    if suite == "action_extraction":
        return run_action_extraction_benchmark(records_path, max_samples=max_samples, use_groq=use_groq)
    if suite == "rag":
        return run_rag_benchmark(records_path, max_samples=max_samples)
    raise ValueError(f"Unsupported evaluation suite: {suite}")


def persist_run_to_postgres(
    run_result: dict,
    workspace_id: str | None = None,
    user_id: str | None = None,
    run_id: str | None = None,
) -> str | None:
    from app.config import settings
    if not settings.database_url:
        return None
    import psycopg2

    final_run_id = run_id or str(uuid.uuid4())
    hw = _hardware_info()
    with psycopg2.connect(settings.database_url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO evaluation_runs (
                  id, workspace_id, created_by, suite_name, dataset_name, dataset_revision,
                  evaluation_type, sample_count, model_config, hardware_info, status, completed_at
                )
                VALUES (%s, %s, %s, %s, %s, 'default', %s, %s, %s::jsonb, %s::jsonb, 'completed', NOW())
                ON CONFLICT (id) DO UPDATE SET
                  sample_count = EXCLUDED.sample_count,
                  model_config = EXCLUDED.model_config,
                  hardware_info = EXCLUDED.hardware_info,
                  status = 'completed',
                  completed_at = NOW()
                """,
                (
                    final_run_id,
                    workspace_id,
                    user_id,
                    run_result["suiteName"],
                    run_result["datasetName"],
                    run_result["evaluationType"],
                    run_result["sampleCount"],
                    json.dumps({"model": run_result["modelName"]}),
                    json.dumps(hw),
                ),
            )
            cur.execute("DELETE FROM evaluation_metrics WHERE run_id = %s", (final_run_id,))
            for m in run_result["metrics"]:
                cur.execute(
                    """
                    INSERT INTO evaluation_metrics (run_id, metric_name, metric_value, unit, sample_count)
                    VALUES (%s, %s, %s, %s, %s)
                    """,
                    (final_run_id, m["name"], float(m["value"]), m["unit"], run_result["sampleCount"]),
                )
        conn.commit()
    return final_run_id


def export_run_files(run_result: dict, run_id: str | None = None) -> dict:
    out_dir = EVAL_ROOT / "results"
    out_dir.mkdir(parents=True, exist_ok=True)
    slug = f"{run_result['suiteName']}_{run_id or datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
    json_path = out_dir / f"{slug}.json"
    csv_path = out_dir / f"{slug}.csv"
    payload = {
        **run_result,
        "runId": run_id,
        "hardware": _hardware_info(),
        "recordedAt": datetime.now(timezone.utc).isoformat(),
    }
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["suite", "dataset", "model", "metric", "value", "unit", "samples"])
        for m in run_result["metrics"]:
            writer.writerow([
                run_result["suiteName"],
                run_result["datasetName"],
                run_result["modelName"],
                m["name"],
                m["value"],
                m["unit"],
                run_result["sampleCount"],
            ])
    return {"json": str(json_path), "csv": str(csv_path)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Run MeetMind reproducible AI evaluation benchmarks.")
    parser.add_argument(
        "--suite",
        choices=["transcription", "diarization", "summarization", "action_extraction", "rag"],
        required=True,
    )
    parser.add_argument("--records", required=True, help="Path to dataset JSONL")
    parser.add_argument("--max-samples", type=int, default=10)
    parser.add_argument("--model", default=None, help="Optional ASR model override")
    parser.add_argument("--language", default=None, help="Optional language code")
    parser.add_argument("--use-groq", action="store_true", help="Evaluate Groq LLM instead of baseline")
    parser.add_argument("--save-db", action="store_true", help="Persist run into PostgreSQL evaluation_runs")
    args = parser.parse_args()

    result = run_suite(
        args.suite,
        Path(args.records),
        max_samples=args.max_samples,
        use_groq=args.use_groq,
        model_name=args.model,
        language=args.language,
    )
    run_id = persist_run_to_postgres(result) if args.save_db else None
    files = export_run_files(result, run_id=run_id)
    print(json.dumps({**result, "runId": run_id, "files": files}, indent=2))


if __name__ == "__main__":
    main()
