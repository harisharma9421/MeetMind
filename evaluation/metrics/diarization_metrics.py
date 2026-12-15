"""Speaker diarization evaluation metrics (DER, speaker count error, frame accuracy)."""

from __future__ import annotations

from scipy.optimize import linear_sum_assignment
import numpy as np


def compute_der(
    reference_turns: list[dict],
    hypothesis_turns: list[dict],
    duration_seconds: float | None = None,
    step_s: float = 0.05,
) -> dict:
    """Compute frame-level Diarization Error Rate with optimal Hungarian speaker mapping."""
    if not reference_turns:
        raise ValueError("reference_turns cannot be empty when computing DER.")

    max_ref = max(float(t["endTime"]) for t in reference_turns)
    max_hyp = max((float(t["endTime"]) for t in hypothesis_turns), default=0.0)
    total_dur = max(float(duration_seconds or 0.0), max_ref, max_hyp)
    n_frames = max(1, int(np.ceil(total_dur / step_s)))

    ref_labels = sorted({str(t["speakerKey"]) for t in reference_turns})
    hyp_labels = sorted({str(t["speakerKey"]) for t in hypothesis_turns})
    ref_idx_map = {lbl: i for i, lbl in enumerate(ref_labels)}
    hyp_idx_map = {lbl: i for i, lbl in enumerate(hyp_labels)}

    ref_frames = [-1] * n_frames
    hyp_frames = [-1] * n_frames

    for turn in reference_turns:
        s = max(0, int(float(turn["startTime"]) / step_s))
        e = min(n_frames, int(np.ceil(float(turn["endTime"]) / step_s)))
        for f in range(s, e):
            ref_frames[f] = ref_idx_map[str(turn["speakerKey"])]

    for turn in hypothesis_turns:
        s = max(0, int(float(turn["startTime"]) / step_s))
        e = min(n_frames, int(np.ceil(float(turn["endTime"]) / step_s)))
        for f in range(s, e):
            hyp_frames[f] = hyp_idx_map[str(turn["speakerKey"])]

    confusion = np.zeros((len(ref_labels), max(1, len(hyp_labels))), dtype=int)
    speech_frames = 0
    missed_frames = 0
    false_alarm_frames = 0

    for r, h in zip(ref_frames, hyp_frames):
        if r >= 0:
            speech_frames += 1
            if h >= 0:
                confusion[r, h] += 1
            else:
                missed_frames += 1
        elif h >= 0:
            false_alarm_frames += 1

    matched_correct = 0
    if hyp_labels:
        row_ind, col_ind = linear_sum_assignment(-confusion)
        matched_correct = int(confusion[row_ind, col_ind].sum())

    speaker_error_frames = max(0, speech_frames - missed_frames - matched_correct)
    denom = max(1, speech_frames)
    der = float(missed_frames + false_alarm_frames + speaker_error_frames) / float(denom)

    # Real macro Jaccard Error Rate (1 - TP / (TP + FP + FN)) per optimally matched reference speaker
    jer_scores: list[float] = []
    if hyp_labels:
        r_map = dict(zip(row_ind.tolist(), col_ind.tolist()))
    else:
        r_map = {}
    for r_i in range(len(ref_labels)):
        ref_total = int(sum(1 for f in ref_frames if f == r_i))
        if r_i in r_map:
            h_i = r_map[r_i]
            tp = int(confusion[r_i, h_i])
            hyp_total = int(sum(1 for f in hyp_frames if f == h_i))
            union = ref_total + hyp_total - tp
            jer_scores.append(1.0 - (float(tp) / float(max(1, union))))
        else:
            jer_scores.append(1.0)
    jer = sum(jer_scores) / max(1, len(jer_scores))
    attribution_accuracy = float(matched_correct) / float(denom)

    return {
        "der": round(der, 4),
        "jer": round(jer, 4),
        "attributionAccuracy": round(attribution_accuracy, 4),
        "missedRate": round(missed_frames / denom, 4),
        "falseAlarmRate": round(false_alarm_frames / denom, 4),
        "confusionRate": round(speaker_error_frames / denom, 4),
        "referenceSpeakerCount": len(ref_labels),
        "hypothesisSpeakerCount": len(hyp_labels),
        "speakerCountError": abs(len(ref_labels) - len(hyp_labels)),
    }
