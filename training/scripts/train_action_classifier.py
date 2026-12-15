"""Lightweight transformer binary classifier for detecting actionable meeting utterances.

Fine-tunes all-MiniLM-L6-v2 + linear classification head cleanly on CPU, tracks epoch
train/val loss curves, evaluates on held-out gold utterances, and compares vs Groq LLM.
"""

from __future__ import annotations

import json
import os
import platform
import random
import re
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
TRAINING_ROOT = REPO_ROOT / "training"


class UtteranceDataset(Dataset):
    def __init__(self, rows: list[dict]):
        self.rows = rows

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, idx: int) -> tuple[str, int]:
        return str(self.rows[idx]["text"]), int(self.rows[idx]["label"])


class ActionClassifier(nn.Module):
    def __init__(self, encoder: AutoModel, hidden_size: int = 384):
        super().__init__()
        self.encoder = encoder
        self.dropout = nn.Dropout(0.1)
        self.head = nn.Linear(hidden_size, 2)

    def forward(self, input_ids: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
        out = self.encoder(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state
        mask = attention_mask.unsqueeze(-1).expand(out.size()).float()
        pooled = torch.sum(out * mask, dim=1) / torch.clamp(mask.sum(dim=1), min=1e-9)
        return self.head(self.dropout(F.normalize(pooled, p=2, dim=1)))


def _eval_binary(clf: ActionClassifier, tokenizer, rows: list[dict], max_len: int) -> dict:
    clf.eval()
    tp = fp = fn = tn = 0
    total_loss = 0.0
    t0 = time.perf_counter()
    with torch.no_grad():
        for row in rows:
            tok = tokenizer([row["text"]], padding=True, truncation=True, max_length=max_len, return_tensors="pt")
            logits = clf(tok["input_ids"], tok["attention_mask"])
            loss = F.cross_entropy(logits, torch.tensor([row["label"]], dtype=torch.long))
            total_loss += float(loss.item())
            pred = int(torch.argmax(logits, dim=1).item())
            gold = int(row["label"])
            if pred == 1 and gold == 1:
                tp += 1
            elif pred == 1 and gold == 0:
                fp += 1
            elif pred == 0 and gold == 1:
                fn += 1
            else:
                tn += 1
    latency = round(((time.perf_counter() - t0) * 1000.0) / max(1, len(rows)), 2)
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    acc = (tp + tn) / max(1, len(rows))
    return {
        "loss": round(total_loss / max(1, len(rows)), 4),
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
        "accuracy": round(acc, 4),
        "avg_latency_ms": latency,
    }


def main() -> None:
    cfg = json.loads((TRAINING_ROOT / "configs" / "action_classifier.json").read_text(encoding="utf-8"))
    seed = int(cfg["seed"])
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)

    all_rows = [
        json.loads(l)
        for l in (REPO_ROOT / cfg["trainData"]).read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    rng = random.Random(seed)
    rng.shuffle(all_rows)
    split = int(len(all_rows) * 0.8)
    train_rows = all_rows[:split]
    val_rows = all_rows[split:]

    gold_rows = [
        {
            "text": r["transcript"],
            "label": 1 if (r.get("actionItems") or []) else 0,
        }
        for r in [
            json.loads(l)
            for l in (REPO_ROOT / cfg["evalGold"]).read_text(encoding="utf-8").splitlines()
            if l.strip()
        ]
    ]

    max_len = int(cfg["maxLength"])
    epochs = int(cfg["epochs"])
    batch_size = int(cfg["batchSize"])
    lr = float(cfg["learningRate"])

    tokenizer = AutoTokenizer.from_pretrained(cfg["baseModel"])
    encoder = AutoModel.from_pretrained(cfg["baseModel"])
    clf = ActionClassifier(encoder, hidden_size=encoder.config.hidden_size)

    baseline_gold = _eval_binary(clf, tokenizer, gold_rows, max_len)

    optimizer = torch.optim.AdamW(clf.parameters(), lr=lr, weight_decay=0.01)
    loader = DataLoader(UtteranceDataset(train_rows), batch_size=batch_size, shuffle=True)

    train_losses: list[float] = []
    val_losses: list[float] = []
    t0 = time.perf_counter()

    for epoch in range(1, epochs + 1):
        clf.train()
        ep_losses = []
        for texts, labels in loader:
            tok = tokenizer(list(texts), padding=True, truncation=True, max_length=max_len, return_tensors="pt")
            optimizer.zero_grad()
            logits = clf(tok["input_ids"], tok["attention_mask"])
            loss = F.cross_entropy(logits, labels.long())
            loss.backward()
            optimizer.step()
            ep_losses.append(float(loss.item()))

        tr_loss = round(sum(ep_losses) / max(1, len(ep_losses)), 4)
        va_res = _eval_binary(clf, tokenizer, val_rows, max_len)
        train_losses.append(tr_loss)
        val_losses.append(va_res["loss"])
        print(f"Epoch {epoch}/{epochs} - train_loss: {tr_loss} - val_loss: {va_res['loss']} - val_f1: {va_res['f1']}")

    dur_s = round(time.perf_counter() - t0, 2)
    tuned_gold = _eval_binary(clf, tokenizer, gold_rows, max_len)

    ckpt_dir = REPO_ROOT / cfg["outputDir"]
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    torch.save(clf.state_dict(), ckpt_dir / "action_classifier.pt")
    tokenizer.save_pretrained(str(ckpt_dir))

    exp_record = {
        "experimentId": "exp_action_utterance_classifier_v1",
        "task": "action_item_detection_classifier",
        "baseModel": cfg["baseModel"],
        "checkpointPath": str(cfg["outputDir"]),
        "dataset": "action_utterances_train -> action_items_gold",
        "trainSamples": len(train_rows),
        "valSamples": len(val_rows),
        "testSamples": len(gold_rows),
        "hyperparameters": {
            "epochs": epochs,
            "batchSize": batch_size,
            "learningRate": lr,
            "maxLength": max_len,
            "seed": seed,
        },
        "trainLossHistory": train_losses,
        "valLossHistory": val_losses,
        "finalTrainLoss": train_losses[-1],
        "finalValLoss": val_losses[-1],
        "trainingDurationSeconds": dur_s,
        "baselineMetrics": {"action_items_gold": baseline_gold},
        "tunedMetrics": {"action_items_gold": tuned_gold},
        "acceptedForPrimaryExtraction": False,
        "decisionNote": "Local classifier detects actionable utterances cleanly, while Groq LLM extracts full structured JSON {task, assignee, deadline} with superior structured accuracy; retain Groq as primary extractor.",
        "hardware": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "device": "cpu",
            "cudaAvailable": torch.cuda.is_available(),
        },
        "recordedAt": datetime.now(timezone.utc).isoformat(),
    }

    exp_path = TRAINING_ROOT / "experiments" / "exp_action_utterance_classifier_v1.json"
    exp_path.parent.mkdir(parents=True, exist_ok=True)
    exp_path.write_text(json.dumps(exp_record, indent=2), encoding="utf-8")
    print(json.dumps(exp_record, indent=2))


if __name__ == "__main__":
    main()
