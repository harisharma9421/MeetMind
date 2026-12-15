"""Contrastive InfoNCE fine-tuning for MeetMind RAG sentence embeddings on CPU/GPU.

Trains on DialogSum training split (`dialogsum_train`), tracks per-epoch train & validation
loss, evaluates BEFORE vs AFTER on held-out DialogSum test & QMSum validation sets, saves
SentenceTransformer-compatible checkpoint + structured experiment record.
"""

from __future__ import annotations

import json
import os
import platform
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")
os.environ.setdefault("OMP_NUM_THREADS", "2")

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset
from transformers import AutoModel, AutoTokenizer

REPO_ROOT = Path(__file__).resolve().parents[2]
EVAL_ROOT = REPO_ROOT / "evaluation"
AI_SERVICE_ROOT = REPO_ROOT / "ai-service"
TRAINING_ROOT = REPO_ROOT / "training"

for p in (str(EVAL_ROOT), str(AI_SERVICE_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from metrics.rag_metrics import compute_retrieval_metrics  # noqa: E402


class PairDataset(Dataset):
    def __init__(self, rows: list[dict]):
        self.rows = rows

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, idx: int) -> tuple[str, str]:
        row = self.rows[idx]
        return str(row["summary"]).strip(), str(row["text"]).strip()[:1200]


def _mean_pool(model_output, attention_mask: torch.Tensor) -> torch.Tensor:
    token_embeddings = model_output.last_hidden_state
    mask = attention_mask.unsqueeze(-1).expand(token_embeddings.size()).float()
    summed = torch.sum(token_embeddings * mask, dim=1)
    counts = torch.clamp(mask.sum(dim=1), min=1e-9)
    return F.normalize(summed / counts, p=2, dim=1)


def _encode_texts(model, tokenizer, texts: list[str], max_length: int, batch_size: int = 8) -> np.ndarray:
    model.eval()
    vecs: list[np.ndarray] = []
    with torch.no_grad():
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            tok = tokenizer(batch, padding=True, truncation=True, max_length=max_length, return_tensors="pt")
            out = model(**tok)
            emb = _mean_pool(out, tok["attention_mask"]).cpu().numpy()
            vecs.append(emb)
    return np.vstack(vecs) if vecs else np.zeros((0, 384), dtype=np.float32)


def _eval_retrieval(model, tokenizer, records_path: Path, max_length: int, k: int = 3) -> dict:
    rows = [json.loads(l) for l in records_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    docs: list[tuple[str, str]] = []
    queries: list[str] = []
    relevants: list[set[str]] = []
    for idx, r in enumerate(rows):
        text = str(r.get("text") or "").strip()
        summary = str(r.get("summary") or "").strip()
        if not text or not summary:
            continue
        doc_id = str(r.get("sampleId") or idx)
        docs.append((doc_id, text[:1200]))
        queries.append(summary)
        relevants.append({doc_id})

    t0 = time.perf_counter()
    doc_vecs = _encode_texts(model, tokenizer, [d[1] for d in docs], max_length=max_length)
    q_vecs = _encode_texts(model, tokenizer, queries, max_length=max_length)
    sims = q_vecs @ doc_vecs.T
    retrieved = [[docs[j][0] for j in np.argsort(-sims[i])[:k]] for i in range(len(queries))]
    latency_ms = round(((time.perf_counter() - t0) * 1000.0) / max(1, len(queries)), 2)

    res = compute_retrieval_metrics(relevants, retrieved, k=k)
    res["avg_query_latency_ms"] = latency_ms
    return res


def _compute_infonce_loss(model, tokenizer, queries: list[str], passages: list[str], max_length: int, temp: float) -> torch.Tensor:
    q_tok = tokenizer(queries, padding=True, truncation=True, max_length=max_length, return_tensors="pt")
    p_tok = tokenizer(passages, padding=True, truncation=True, max_length=max_length, return_tensors="pt")
    q_emb = _mean_pool(model(**q_tok), q_tok["attention_mask"])
    p_emb = _mean_pool(model(**p_tok), p_tok["attention_mask"])
    logits = (q_emb @ p_emb.T) / temp
    labels = torch.arange(logits.size(0), device=logits.device)
    loss_q = F.cross_entropy(logits, labels)
    loss_p = F.cross_entropy(logits.T, labels)
    return 0.5 * (loss_q + loss_p)


def main() -> None:
    cfg = json.loads((TRAINING_ROOT / "configs" / "embedding_finetune.json").read_text(encoding="utf-8"))
    seed = int(cfg["seed"])
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)

    train_all = [
        json.loads(l)
        for l in (REPO_ROOT / cfg["trainRecords"]).read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    train_all = [r for r in train_all if r.get("text") and r.get("summary")]
    rng = random.Random(seed)
    rng.shuffle(train_all)
    val_count = max(8, int(len(train_all) * float(cfg["valFraction"])))
    val_rows = train_all[:val_count]
    train_rows = train_all[val_count:]

    base_model = cfg["baseModel"]
    max_len = int(cfg["maxLength"])
    batch_size = int(cfg["batchSize"])
    epochs = int(cfg["epochs"])
    lr = float(cfg["learningRate"])
    temp = float(cfg["temperature"])

    tokenizer = AutoTokenizer.from_pretrained(base_model)
    model = AutoModel.from_pretrained(base_model)

    dialog_test_path = REPO_ROOT / cfg["evalTestRecords"]
    qmsum_val_path = REPO_ROOT / cfg["evalQmsumRecords"]

    baseline_dialog = _eval_retrieval(model, tokenizer, dialog_test_path, max_length=max_len)
    baseline_qmsum = _eval_retrieval(model, tokenizer, qmsum_val_path, max_length=max_len)

    train_loader = DataLoader(PairDataset(train_rows), batch_size=batch_size, shuffle=True)
    val_loader = DataLoader(PairDataset(val_rows), batch_size=batch_size, shuffle=False)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)

    train_losses: list[float] = []
    val_losses: list[float] = []
    t_start = time.perf_counter()

    for epoch in range(1, epochs + 1):
        model.train()
        ep_train = []
        for q_batch, p_batch in train_loader:
            if len(q_batch) < 2:
                continue
            optimizer.zero_grad()
            loss = _compute_infonce_loss(model, tokenizer, list(q_batch), list(p_batch), max_len, temp)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            ep_train.append(float(loss.item()))

        model.eval()
        ep_val = []
        with torch.no_grad():
            for q_batch, p_batch in val_loader:
                if len(q_batch) < 2:
                    continue
                v_loss = _compute_infonce_loss(model, tokenizer, list(q_batch), list(p_batch), max_len, temp)
                ep_val.append(float(v_loss.item()))

        avg_tr = round(sum(ep_train) / max(1, len(ep_train)), 4)
        avg_va = round(sum(ep_val) / max(1, len(ep_val)), 4)
        train_losses.append(avg_tr)
        val_losses.append(avg_va)
        print(f"Epoch {epoch}/{epochs} - train_loss: {avg_tr} - val_loss: {avg_va}")

    duration_s = round(time.perf_counter() - t_start, 2)

    tuned_dialog = _eval_retrieval(model, tokenizer, dialog_test_path, max_length=max_len)
    tuned_qmsum = _eval_retrieval(model, tokenizer, qmsum_val_path, max_length=max_len)

    out_dir = REPO_ROOT / cfg["outputDir"]
    out_dir.mkdir(parents=True, exist_ok=True)
    # Save via SentenceTransformer so HuggingFaceEmbeddings loads modular config seamlessly
    from sentence_transformers import SentenceTransformer

    st = SentenceTransformer(base_model, device="cpu")
    st[0].auto_model.load_state_dict(model.state_dict())
    st.save(str(out_dir))

    # Acceptance gate: tuned model only replaces default if QMSum MRR improved or matched cleanly
    improved_qmsum = tuned_qmsum["mrr"] >= baseline_qmsum["mrr"] and tuned_qmsum["recall@3"] >= baseline_qmsum["recall@3"]
    strictly_better = tuned_qmsum["mrr"] > baseline_qmsum["mrr"] or tuned_dialog["mrr"] > baseline_dialog["mrr"]
    accepted = bool(improved_qmsum and strictly_better)

    exp_record = {
        "experimentId": "exp_rag_embedding_finetune_v1",
        "task": "rag_embedding_finetuning",
        "baseModel": base_model,
        "checkpointPath": str(cfg["outputDir"]),
        "dataset": "dialogsum_train -> eval(dialogsum_test, qmsum_val)",
        "trainSamples": len(train_rows),
        "valSamples": len(val_rows),
        "testSamples": baseline_dialog["queryCount"] + baseline_qmsum["queryCount"],
        "hyperparameters": {
            "epochs": epochs,
            "batchSize": batch_size,
            "learningRate": lr,
            "temperature": temp,
            "maxLength": max_len,
            "loss": "Symmetric InfoNCE / MultipleNegativesRanking",
            "seed": seed,
        },
        "trainLossHistory": train_losses,
        "valLossHistory": val_losses,
        "finalTrainLoss": train_losses[-1],
        "finalValLoss": val_losses[-1],
        "trainingDurationSeconds": duration_s,
        "baselineMetrics": {
            "dialogsum_test": baseline_dialog,
            "qmsum_val": baseline_qmsum,
        },
        "tunedMetrics": {
            "dialogsum_test": tuned_dialog,
            "qmsum_val": tuned_qmsum,
        },
        "acceptedForIntegration": accepted,
        "hardware": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "device": "cpu",
            "cudaAvailable": torch.cuda.is_available(),
        },
        "recordedAt": datetime.now(timezone.utc).isoformat(),
    }

    exp_dir = TRAINING_ROOT / "experiments"
    exp_dir.mkdir(parents=True, exist_ok=True)
    exp_path = exp_dir / "exp_rag_embedding_finetune_v1.json"
    exp_path.write_text(json.dumps(exp_record, indent=2), encoding="utf-8")
    print(json.dumps(exp_record, indent=2))


if __name__ == "__main__":
    main()
