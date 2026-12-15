"""Action item extraction benchmark runner (Precision, Recall, F1, Assignee & Deadline accuracy)."""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

from metrics.extraction_metrics import compute_extraction_metrics

# Deterministic rule-based baseline extractor for non-LLM baseline comparison
_ACTION_RE = re.compile(
    r"\b(?P<assignee>[A-Z][a-z]+)\s+(?:will|needs to|agreed to|must|should)\s+(?P<task>[^.]+?)(?:\s+(?:by|before|on)\s+(?P<due>[^.]+))?\.",
    re.IGNORECASE,
)


def _rule_extract(text: str) -> list[dict]:
    items = []
    for match in _ACTION_RE.finditer(text):
        task = match.group("task").strip()
        if match.group("due"):
            items.append({
                "task": task,
                "assignee": match.group("assignee").strip(),
                "dueDate": match.group("due").strip(),
            })
        else:
            items.append({
                "task": task,
                "assignee": match.group("assignee").strip(),
                "dueDate": None,
            })
    return items


def run_action_extraction_benchmark(
    dataset_path: Path,
    max_samples: int = 10,
    use_groq: bool = False,
) -> dict:
    rows = [json.loads(l) for l in dataset_path.read_text(encoding="utf-8").splitlines() if l.strip()][:max_samples]
    model_name = "deterministic-rule-baseline"

    all_gold: list[dict] = []
    all_pred: list[dict] = []
    assignee_hits = 0
    assignee_total = 0
    deadline_hits = 0
    deadline_total = 0
    latencies: list[float] = []

    llm = None
    if use_groq:
        from app.config import settings
        from app.services.llm_service import build_llm
        from app.services.text_utils import content_to_text

        llm = build_llm(temperature=0.0)
        model_name = settings.groq_model

    for row in rows:
        transcript = str(row.get("transcript") or row.get("text") or "").strip()
        gold_items = row.get("actionItems") or []
        if not transcript:
            continue

        t0 = time.perf_counter()
        if llm is not None:
            prompt = (
                "Extract explicit action items as JSON {\"actionItems\": [{\"task\": str, \"assignee\": str|null, \"dueDate\": str|null}]}. "
                "Never invent owners or dates. Return only valid JSON.\n\nTranscript:\n" + transcript[:4000]
            )
            raw = content_to_text(llm.invoke(prompt).content).strip()
            raw = re.sub(r"^```json\s*|\s*```$", "", raw, flags=re.IGNORECASE).strip()
            try:
                parsed = json.loads(raw)
            except Exception:
                m = re.search(r"\{.*\}", raw, re.DOTALL)
                parsed = json.loads(m.group(0)) if m else {}
            pred_items = parsed.get("actionItems") or []
        else:
            pred_items = _rule_extract(transcript)
        latencies.append((time.perf_counter() - t0) * 1000.0)

        all_gold.extend(gold_items)
        all_pred.extend(pred_items)

        for g in gold_items:
            if g.get("assignee"):
                assignee_total += 1
                g_ass = str(g["assignee"]).lower()
                if any(str(p.get("assignee") or "").lower() == g_ass for p in pred_items):
                    assignee_hits += 1
            if g.get("dueDate"):
                deadline_total += 1
                g_due = str(g["dueDate"]).lower()
                if any(str(p.get("dueDate") or "").lower() == g_due for p in pred_items):
                    deadline_hits += 1

    scores = compute_extraction_metrics(all_gold, all_pred)
    assignee_acc = round(assignee_hits / assignee_total, 4) if assignee_total else 0.0
    deadline_acc = round(deadline_hits / deadline_total, 4) if deadline_total else 0.0
    avg_lat = round(sum(latencies) / len(latencies), 2) if latencies else 0.0

    return {
        "suiteName": "action_extraction_baseline" if not use_groq else "action_extraction_groq_llm",
        "evaluationType": "action_extraction",
        "datasetName": dataset_path.stem,
        "modelName": model_name,
        "sampleCount": len(rows),
        "metrics": [
            {"name": "precision", "value": scores["precision"], "unit": "score"},
            {"name": "recall", "value": scores["recall"], "unit": "score"},
            {"name": "f1", "value": scores["f1"], "unit": "score"},
            {"name": "assignee_accuracy", "value": assignee_acc, "unit": "ratio"},
            {"name": "deadline_accuracy", "value": deadline_acc, "unit": "ratio"},
            {"name": "avg_latency_ms", "value": avg_lat, "unit": "ms"},
        ],
    }
