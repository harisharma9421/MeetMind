"""ASR evaluation metrics using jiwer (WER and CER)."""

from __future__ import annotations

import re
import jiwer


def normalize_transcript(text: str) -> str:
    cleaned = re.sub(r"[^\w\s']", " ", str(text or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def compute_asr_metrics(references: list[str], hypotheses: list[str]) -> dict:
    if len(references) != len(hypotheses) or not references:
        raise ValueError("references and hypotheses must be non-empty lists of equal length.")

    norm_refs = [normalize_transcript(r) for r in references]
    norm_hyps = [normalize_transcript(h) for h in hypotheses]

    wer_val = float(jiwer.wer(norm_refs, norm_hyps))
    cer_val = float(jiwer.cer(norm_refs, norm_hyps))
    return {
        "wer": round(wer_val, 4),
        "cer": round(cer_val, 4),
        "sampleCount": len(references),
    }
