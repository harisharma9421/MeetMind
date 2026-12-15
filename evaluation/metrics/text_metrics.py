"""Summarization evaluation metrics (ROUGE-1, ROUGE-2, ROUGE-L)."""

from __future__ import annotations

from rouge_score import rouge_scorer


def compute_rouge_metrics(references: list[str], predictions: list[str]) -> dict:
    if len(references) != len(predictions) or not references:
        raise ValueError("references and predictions must be non-empty lists of equal length.")

    scorer = rouge_scorer.RougeScorer(["rouge1", "rouge2", "rougeL"], use_stemmer=True)
    totals = {"rouge1": 0.0, "rouge2": 0.0, "rougeL": 0.0}

    for ref, pred in zip(references, predictions):
        scores = scorer.score(str(ref or ""), str(pred or ""))
        for key in totals:
            totals[key] += float(scores[key].fmeasure)

    n = float(len(references))
    return {
        "rouge1": round(totals["rouge1"] / n, 4),
        "rouge2": round(totals["rouge2"] / n, 4),
        "rougeL": round(totals["rougeL"] / n, 4),
        "sampleCount": len(references),
    }
