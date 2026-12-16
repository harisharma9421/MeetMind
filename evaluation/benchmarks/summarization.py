"""Summarization benchmark runner (ROUGE-1/2/L + latency) for extractive baseline or Groq LLM."""

from __future__ import annotations

import json
import time
from pathlib import Path

from metrics.text_metrics import compute_rouge_metrics, compute_semantic_and_coverage


def run_summarization_benchmark(
    dataset_path: Path,
    max_samples: int = 10,
    use_groq: bool = False,
) -> dict:
    rows = [json.loads(l) for l in dataset_path.read_text(encoding="utf-8").splitlines() if l.strip()][:max_samples]
    sources: list[str] = []
    refs: list[str] = []
    preds: list[str] = []
    latencies: list[float] = []
    model_name = "extractive-lead2-baseline"

    llm = None
    groq_manager = None
    if use_groq:
        from app.config import settings
        from app.services.groq_manager import estimate_tokens, groq_manager as _groq_manager
        from app.services.llm_service import build_llm
        from app.services.text_utils import content_to_text

        groq_manager = _groq_manager
        llm = build_llm(temperature=0.1)
        model_name = settings.groq_model

    for row in rows:
        source_text = str(row.get("text") or "").strip()
        ref_summary = str(row.get("summary") or "").strip()
        if not source_text or not ref_summary:
            continue
        t0 = time.perf_counter()
        if llm is not None and groq_manager is not None:
            prompt = (
                "Summarize the following conversation in 1-2 concise factual sentences without adding external facts.\n\n"
                + source_text[:6000]
            )
            res = groq_manager.execute(
                lambda: llm.invoke(prompt),
                estimated_tokens=estimate_tokens(prompt) + 256,
                priority=3,
            )
            pred = content_to_text(res["response"].content)
        else:
            sentences = [s.strip() for s in source_text.replace("\n", " ").split(".") if s.strip()]
            pred = ". ".join(sentences[:2]) + ("." if sentences[:2] else "")
        latencies.append((time.perf_counter() - t0) * 1000.0)
        sources.append(source_text)
        refs.append(ref_summary)
        preds.append(pred)

    if not refs:
        raise ValueError(f"No valid source+summary rows found in {dataset_path}")

    rouge = compute_rouge_metrics(refs, preds)
    sem = compute_semantic_and_coverage(refs, preds, sources)
    avg_latency = round(sum(latencies) / len(latencies), 2) if latencies else 0.0
    return {
        "suiteName": "summarization_baseline" if not use_groq else "summarization_groq_llm",
        "evaluationType": "summarization",
        "datasetName": dataset_path.parent.parent.name if dataset_path.name == "records.jsonl" else dataset_path.stem,
        "modelName": model_name,
        "sampleCount": len(refs),
        "metrics": [
            {"name": "rouge1", "value": rouge["rouge1"], "unit": "f1"},
            {"name": "rouge2", "value": rouge["rouge2"], "unit": "f1"},
            {"name": "rougeL", "value": rouge["rougeL"], "unit": "f1"},
            {"name": "semantic_similarity", "value": sem["semantic_similarity"], "unit": "score"},
            {"name": "lexical_grounding", "value": sem["lexical_grounding"], "unit": "ratio"},
            {"name": "avg_latency_ms", "value": avg_latency, "unit": "ms"},
        ],
    }
