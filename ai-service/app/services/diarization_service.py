"""Optional speaker diarization service accepting decoded 16 kHz mono waveforms.

Supports:
1. Pyannote.audio (`pyannote/speaker-diarization-3.1`) when installed and HF_TOKEN is configured.
2. Acoustic MFCC/spectral clustering fallback (NumPy + SciPy + scikit-learn) when enabled
   for CPU-only environments without gated HF tokens.
Never invokes system FFmpeg executables and never fabricates speaker names.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import numpy as np

from app.config import settings

logger = logging.getLogger("meetmind.diarization")

_pyannote_pipeline = None


def diarization_status() -> dict:
    import importlib.util

    pyannote_installed = False
    try:
        pyannote_installed = importlib.util.find_spec("pyannote.audio") is not None
    except Exception:
        pyannote_installed = False

    sklearn_installed = False
    try:
        sklearn_installed = importlib.util.find_spec("sklearn.cluster") is not None
    except Exception:
        sklearn_installed = False

    return {
        "enabled": settings.diarization_enabled,
        "pyannoteInstalled": pyannote_installed,
        "hfTokenConfigured": bool(settings.hf_token),
        "pyannoteModel": settings.diarization_model,
        "acousticFallbackAvailable": sklearn_installed,
        "ready": bool(
            settings.diarization_enabled
            and ((pyannote_installed and bool(settings.hf_token)) or sklearn_installed)
        ),
    }


def _run_pyannote(samples: np.ndarray, sample_rate: int, expected_speakers: int | None) -> list[dict]:
    global _pyannote_pipeline
    import torch
    from pyannote.audio import Pipeline

    if _pyannote_pipeline is None:
        _pyannote_pipeline = Pipeline.from_pretrained(
            settings.diarization_model,
            token=settings.hf_token,
        )

    waveform = torch.from_numpy(samples).float().unsqueeze(0)
    kwargs: dict[str, Any] = {}
    if expected_speakers and expected_speakers >= 1:
        kwargs["num_speakers"] = int(expected_speakers)

    diarization = _pyannote_pipeline({"waveform": waveform, "sample_rate": sample_rate}, **kwargs)
    turns: list[dict] = []
    label_map: dict[str, str] = {}

    for turn, _, raw_label in diarization.itertracks(yield_label=True):
        if raw_label not in label_map:
            label_map[raw_label] = f"Speaker {len(label_map) + 1}"
        turns.append({
            "speakerKey": str(raw_label),
            "speakerLabel": label_map[raw_label],
            "startTime": round(float(turn.start), 3),
            "endTime": round(float(turn.end), 3),
        })
    return turns


def _run_acoustic_diarization(
    samples: np.ndarray,
    sample_rate: int,
    expected_speakers: int | None = None,
    window_s: float = 1.5,
    hop_s: float = 0.75,
) -> list[dict]:
    """Deterministic CPU-compatible acoustic segmentation using log-mel/spectral features + AgglomerativeClustering."""
    from scipy.signal import stft
    from sklearn.cluster import AgglomerativeClustering
    from sklearn.metrics import silhouette_score
    from sklearn.preprocessing import StandardScaler

    win_len = int(window_s * sample_rate)
    hop_len = int(hop_s * sample_rate)
    if samples.size < win_len * 2:
        return []

    features = []
    windows: list[tuple[float, float]] = []
    energies = []

    for start_idx in range(0, samples.size - win_len + 1, hop_len):
        chunk = samples[start_idx:start_idx + win_len]
        rms = float(np.sqrt(np.mean(chunk ** 2)))
        energies.append(rms)
        _, _, zxx = stft(chunk, fs=sample_rate, nperseg=min(512, chunk.size))
        mag = np.abs(zxx) + 1e-8
        # Summarize spectral envelope across 16 log-spaced frequency bands
        band_edges = np.linspace(0, mag.shape[0], 17, dtype=int)
        band_feats = [
            float(np.mean(np.log1p(mag[band_edges[i]:band_edges[i + 1]])))
            for i in range(16)
            if band_edges[i + 1] > band_edges[i]
        ]
        # Zero-crossing rate + RMS energy help distinguish speaker vocal pitch/cadence
        zcr = float(np.mean(np.abs(np.diff(np.signbit(chunk)))))
        features.append(band_feats + [rms, zcr])
        windows.append((start_idx / sample_rate, (start_idx + win_len) / sample_rate))

    if len(features) < 2:
        return []

    energy_arr = np.array(energies)
    speech_thresh = max(1e-4, float(np.percentile(energy_arr, 25)) * 0.5)
    active_indices = [i for i, e in enumerate(energies) if e >= speech_thresh]
    if len(active_indices) < 2:
        return []

    active_x = StandardScaler().fit_transform(np.array([features[i] for i in active_indices]))

    if expected_speakers and expected_speakers >= 1:
        n_clusters = min(int(expected_speakers), len(active_indices))
    else:
        best_k = 1
        best_score = -1.0
        max_k = min(6, len(active_indices) - 1)
        for k in range(2, max_k + 1):
            labels = AgglomerativeClustering(n_clusters=k).fit_predict(active_x)
            if len(set(labels)) < 2:
                continue
            score = float(silhouette_score(active_x, labels))
            if score > best_score:
                best_score = score
                best_k = k
        n_clusters = best_k if best_score > 0.18 else 1

    if n_clusters <= 1:
        labels = np.zeros(len(active_indices), dtype=int)
    else:
        labels = AgglomerativeClustering(n_clusters=n_clusters).fit_predict(active_x)

    # Map cluster IDs in chronological order of first appearance to Speaker 1, Speaker 2, ...
    cluster_order: dict[int, int] = {}
    turns: list[dict] = []
    for idx_pos, win_idx in enumerate(active_indices):
        raw_cluster = int(labels[idx_pos])
        if raw_cluster not in cluster_order:
            cluster_order[raw_cluster] = len(cluster_order) + 1
        spk_num = cluster_order[raw_cluster]
        start_t, end_t = windows[win_idx]
        if turns and turns[-1]["speakerKey"] == f"SPEAKER_{spk_num:02d}" and start_t <= turns[-1]["endTime"] + 0.5:
            turns[-1]["endTime"] = round(max(turns[-1]["endTime"], end_t), 3)
        else:
            turns.append({
                "speakerKey": f"SPEAKER_{spk_num:02d}",
                "speakerLabel": f"Speaker {spk_num}",
                "startTime": round(start_t, 3),
                "endTime": round(end_t, 3),
            })
    return turns


def diarize_audio(
    samples: np.ndarray,
    sample_rate: int = 16000,
    expected_speakers: int | None = None,
) -> dict:
    """Identify speaker turns from decoded audio samples.

    Gracefully returns available=False if diarization is disabled or unavailable,
    so transcription still succeeds without fabricated labels.
    """
    if not settings.diarization_enabled:
        return {
            "available": False,
            "engine": None,
            "reason": "Speaker diarization is disabled in configuration.",
            "turns": [],
            "speakerCount": 0,
        }

    # Try Pyannote first if installed and HF_TOKEN is explicitly provided.
    try:
        import pyannote.audio  # noqa: F401
        if settings.hf_token:
            turns = _run_pyannote(samples, sample_rate, expected_speakers)
            speakers = {t["speakerKey"] for t in turns}
            return {
                "available": True,
                "engine": "pyannote",
                "reason": None,
                "turns": turns,
                "speakerCount": len(speakers),
            }
    except Exception as exc:
        logger.warning("Pyannote diarization unavailable, falling back: %s", exc)

    # Acoustic fallback using SciPy + scikit-learn on decoded waveform
    try:
        turns = _run_acoustic_diarization(samples, sample_rate, expected_speakers=expected_speakers)
        if not turns:
            return {
                "available": False,
                "engine": "acoustic_mfcc",
                "reason": "Recording too short or quiet for speaker segmentation.",
                "turns": [],
                "speakerCount": 0,
            }
        speakers = {t["speakerKey"] for t in turns}
        return {
            "available": True,
            "engine": "acoustic_mfcc",
            "reason": None if settings.hf_token else "Using CPU acoustic clustering (set HF_TOKEN for Pyannote 3.1).",
            "turns": turns,
            "speakerCount": len(speakers),
        }
    except Exception as exc:
        return {
            "available": False,
            "engine": None,
            "reason": f"Speaker diarization unavailable: {exc}",
            "turns": [],
            "speakerCount": 0,
        }


def align_speakers_with_segments(segments: list[dict], turns: list[dict]) -> list[dict]:
    """Attach the best-overlapping speaker turn to each transcript segment."""
    if not turns:
        return [
            {**seg, "speakerKey": None, "speakerLabel": None}
            for seg in segments
        ]

    aligned: list[dict] = []
    for seg in segments:
        s0 = float(seg.get("startTime", 0.0))
        s1 = float(seg.get("endTime", s0))
        best_turn = None
        best_overlap = 0.0

        for turn in turns:
            overlap = min(s1, float(turn["endTime"])) - max(s0, float(turn["startTime"]))
            if overlap > best_overlap:
                best_overlap = overlap
                best_turn = turn

        if best_turn is None:
            # Fallback to nearest midpoint if segment falls in a brief pause between turns
            mid = 0.5 * (s0 + s1)
            best_turn = min(
                turns,
                key=lambda t: min(abs(mid - float(t["startTime"])), abs(mid - float(t["endTime"]))),
            )

        aligned.append({
            **seg,
            "speakerKey": best_turn["speakerKey"] if best_turn else None,
            "speakerLabel": best_turn["speakerLabel"] if best_turn else None,
        })
    return aligned
