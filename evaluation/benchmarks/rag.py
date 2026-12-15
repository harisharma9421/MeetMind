"""RAG dense retrieval benchmark runner (Recall@K, Precision@K, MRR, latency)."""

from __future__ import annotations

import json
import time
from pathlib import Path

from metrics.rag_metrics import compute_retrieval_metrics


def run_rag_benchmark(dataset_path: Path, max_samples: int = 8, k: int = 3) -> dict:
    from app.config import settings
    from langchain_huggingface import HuggingFaceEmbeddings
    import numpy as np

    rows = [json.loads(l) for l in dataset_path.read_text(encoding="utf-8").splitlines() if l.strip()][:max_samples]
    docs: list[tuple[str, str]] = []
    queries: list[str] = []
    relevant_sets: list[set[str]] = []

    for idx, row in enumerate(rows):
        doc_id = str(row.get("sampleId") or idx)
        text = str(row.get("text") or "").strip()
        summary = str(row.get("summary") or "").strip()
        if not text or not summary:
            continue
        docs.append((doc_id, text[:1200]))
        queries.append(summary)
        relevant_sets.append({doc_id})

    if not docs:
        raise ValueError(f"No valid retrieval documents found in {dataset_path}")

    embedder = HuggingFaceEmbeddings(
        model_name=settings.embedding_model,
        model_kwargs={"device": "cpu"},
        encode_kwargs={"normalize_embeddings": True},
    )
    t0 = time.perf_counter()
    doc_vecs = np.array(embedder.embed_documents([d[1] for d in docs]), dtype=np.float32)
    q_vecs = np.array([embedder.embed_query(q) for q in queries], dtype=np.float32)
    sims = q_vecs @ doc_vecs.T
    retrieved = [[docs[j][0] for j in np.argsort(-sims[i])[:k]] for i in range(len(queries))]
    latency_ms = round(((time.perf_counter() - t0) * 1000.0) / max(1, len(queries)), 2)

    retrieval = compute_retrieval_metrics(relevant_sets, retrieved, k=k)
    return {
        "suiteName": "rag_dense_retrieval",
        "evaluationType": "rag",
        "datasetName": dataset_path.parent.parent.name if dataset_path.name == "records.jsonl" else dataset_path.stem,
        "modelName": settings.embedding_model,
        "sampleCount": len(queries),
        "metrics": [
            {"name": f"recall@{k}", "value": retrieval[f"recall@{k}"], "unit": "ratio"},
            {"name": f"precision@{k}", "value": retrieval[f"precision@{k}"], "unit": "ratio"},
            {"name": "mrr", "value": retrieval["mrr"], "unit": "score"},
            {"name": "avg_query_latency_ms", "value": latency_ms, "unit": "ms"},
        ],
    }
