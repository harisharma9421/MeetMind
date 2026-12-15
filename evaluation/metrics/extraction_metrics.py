"""Action item & decision extraction evaluation metrics (Precision, Recall, F1, attribute accuracy)."""

from __future__ import annotations

from rapidfuzz import fuzz


def compute_extraction_metrics(
    reference_items: list[dict],
    predicted_items: list[dict],
    text_key: str = "task",
    similarity_threshold: int = 65,
) -> dict:
    """Match predicted items greedily against references using normalized token ratio."""
    matched_refs: set[int] = set()
    tp = 0
    assignee_correct = 0
    deadline_correct = 0

    for pred in predicted_items:
        p_text = str(pred.get(text_key) or "").strip().lower()
        if not p_text:
            continue
        best_idx = -1
        best_score = -1.0
        for idx, ref in enumerate(reference_items):
            if idx in matched_refs:
                continue
            r_text = str(ref.get(text_key) or "").strip().lower()
            score = fuzz.token_set_ratio(p_text, r_text)
            if score > best_score:
                best_score = score
                best_idx = idx
        if best_idx >= 0 and best_score >= similarity_threshold:
            matched_refs.add(best_idx)
            tp += 1
            ref = reference_items[best_idx]
            if str(pred.get("assignedTo", "")).strip().lower() == str(ref.get("assignedTo", "")).strip().lower():
                assignee_correct += 1
            if str(pred.get("deadline", "")).strip().lower() == str(ref.get("deadline", "")).strip().lower():
                deadline_correct += 1

    precision = tp / len(predicted_items) if predicted_items else (1.0 if not reference_items else 0.0)
    recall = tp / len(reference_items) if reference_items else 1.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "assigneeAccuracy": round(assignee_correct / tp, 4) if tp else 0.0,
        "deadlineAccuracy": round(deadline_correct / tp, 4) if tp else 0.0,
        "truePositives": tp,
        "predictedCount": len(predicted_items),
        "referenceCount": len(reference_items),
    }
