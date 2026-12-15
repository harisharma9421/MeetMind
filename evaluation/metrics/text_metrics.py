"""Summarization evaluation metrics (ROUGE-1, ROUGE-2, ROUGE-L, embedding semantic similarity, coverage)."""

from __future__ import annotations

import re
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


def compute_semantic_and_coverage(
    references: list[str],
    predictions: list[str],
    sources: list[str] | None = None,
) -> dict:
    """Compute embedding-based semantic similarity (BERTScore proxy) and lexical coverage."""
    from sentence_transformers import SentenceTransformer
    import numpy as np

    model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2", device="cpu")
    ref_vecs = model.encode(references, normalize_embeddings=True)
    pred_vecs = model.encode(predictions, normalize_embeddings=True)
    sims = [float(np.dot(r, p)) for r, p in zip(ref_vecs, pred_vecs)]

    out = {"semantic_similarity": round(sum(sims) / max(1, len(sims)), 4)}
    if sources:
        covs = []
        for pred, src in zip(predictions, sources):
            src_tokens = set(re.findall(r"[a-z0-9]{4,}", (src or "").lower()))
            pred_tokens = set(re.findall(r"[a-z0-9]{4,}", (pred or "").lower()))
            covs.append(len(pred_tokens & src_tokens) / max(1, len(pred_tokens)))
        out["lexical_grounding"] = round(sum(covs) / max(1, len(covs)), 4)
    return out
