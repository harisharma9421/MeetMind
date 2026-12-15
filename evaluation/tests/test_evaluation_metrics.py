"""Unit tests for AI evaluation metrics (WER, CER, DER, ROUGE, F1, Recall@K, MRR)."""

from __future__ import annotations

import sys
from pathlib import Path

EVAL_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EVAL_ROOT))

from metrics.asr_metrics import compute_asr_metrics  # noqa: E402
from metrics.diarization_metrics import compute_der  # noqa: E402
from metrics.extraction_metrics import compute_extraction_metrics  # noqa: E402
from metrics.rag_metrics import compute_citation_coverage, compute_retrieval_metrics  # noqa: E402
from metrics.text_metrics import compute_rouge_metrics  # noqa: E402


def test_asr_wer_and_cer():
    res = compute_asr_metrics(
        ["We will use PostgreSQL for the primary database."],
        ["we will use postgresql for the primary database"],
    )
    assert res["wer"] == 0.0
    assert res["cer"] == 0.0

    noisy = compute_asr_metrics(["hello world"], ["hello word"])
    assert noisy["wer"] == 0.5
    assert 0.0 < noisy["cer"] < 0.3


def test_diarization_der_permutation_invariant():
    ref = [
        {"speakerKey": "A", "startTime": 0.0, "endTime": 2.0},
        {"speakerKey": "B", "startTime": 2.0, "endTime": 4.0},
    ]
    # Swapped speaker keys should still yield 0.0 DER under optimal Hungarian mapping
    hyp = [
        {"speakerKey": "SPEAKER_01", "startTime": 0.0, "endTime": 2.0},
        {"speakerKey": "SPEAKER_00", "startTime": 2.0, "endTime": 4.0},
    ]
    res = compute_der(ref, hyp)
    assert res["der"] == 0.0
    assert res["speakerCountError"] == 0


def test_rouge_metrics():
    res = compute_rouge_metrics(
        ["The team decided to ship the authentication API on Friday."],
        ["The team decided to ship the authentication API by Friday."],
    )
    assert res["rouge1"] > 0.8
    assert res["rougeL"] > 0.8


def test_extraction_precision_recall_f1():
    refs = [
        {"task": "Develop authentication API", "assignedTo": "Amit", "deadline": "Friday"},
        {"task": "Write test cases", "assignedTo": "Rahul", "deadline": "Not specified"},
    ]
    preds = [
        {"task": "Develop the authentication API", "assignedTo": "Amit", "deadline": "Friday"},
    ]
    res = compute_extraction_metrics(refs, preds)
    assert res["precision"] == 1.0
    assert res["recall"] == 0.5
    assert round(res["f1"], 4) == round(2 * 1.0 * 0.5 / 1.5, 4)
    assert res["assigneeAccuracy"] == 1.0


def test_rag_retrieval_metrics():
    res = compute_retrieval_metrics(
        relevant_ids_per_query=[{"m1"}, {"m2"}],
        retrieved_ids_per_query=[["m1", "m3"], ["m4", "m2"]],
        k=2,
    )
    assert res["recall@2"] == 1.0
    assert res["mrr"] == 0.75
    cov = compute_citation_coverage([{"sources": [{"meetingId": "m1"}]}, {"sources": []}])
    assert cov["citationCoverage"] == 0.5
