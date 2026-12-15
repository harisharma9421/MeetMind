"""RAG retrieval and citation evaluation metrics (Recall@K, Precision@K, MRR, faithfulness overlap)."""

from __future__ import annotations


def compute_retrieval_metrics(
    relevant_ids_per_query: list[set[str]],
    retrieved_ids_per_query: list[list[str]],
    k: int = 5,
) -> dict:
    if len(relevant_ids_per_query) != len(retrieved_ids_per_query) or not relevant_ids_per_query:
        raise ValueError("relevant_ids_per_query and retrieved_ids_per_query must be non-empty equal-length lists.")

    recalls = []
    precisions = []
    reciprocal_ranks = []

    for rel, ret in zip(relevant_ids_per_query, retrieved_ids_per_query):
        top_k = [str(x) for x in ret[:k]]
        rel_set = {str(x) for x in rel}
        hits = [item for item in top_k if item in rel_set]

        recalls.append(len(hits) / len(rel_set) if rel_set else 0.0)
        precisions.append(len(hits) / max(1, min(k, len(top_k))) if top_k else 0.0)

        rr = 0.0
        for rank, item in enumerate(top_k, start=1):
            if item in rel_set:
                rr = 1.0 / float(rank)
                break
        reciprocal_ranks.append(rr)

    n = float(len(relevant_ids_per_query))
    return {
        f"recall@{k}": round(sum(recalls) / n, 4),
        f"precision@{k}": round(sum(precisions) / n, 4),
        "mrr": round(sum(reciprocal_ranks) / n, 4),
        "queryCount": len(relevant_ids_per_query),
    }


def compute_citation_coverage(responses: list[dict]) -> dict:
    """Measure how many non-empty responses include valid retrieved sources."""
    if not responses:
        return {"citationCoverage": 0.0, "sampleCount": 0}
    with_sources = sum(1 for r in responses if isinstance(r.get("sources"), list) and len(r["sources"]) > 0)
    return {
        "citationCoverage": round(with_sources / len(responses), 4),
        "sampleCount": len(responses),
    }
