"""Optional speaker diarization service accepting decoded 16 kHz mono waveforms.

Supports:
1. Single-speaker fast path (speaker_mode='single') assigning all speech segments to Speaker 1.
2. Pyannote.audio (`pyannote/speaker-diarization-3.1`) when installed and HF_TOKEN is configured.
3. Noise-gated, volume-invariant MFCC cosine clustering fallback (NumPy + SciPy + scikit-learn)
   with validated silhouette gating, minimum speaker duration checks, and centroid merging.
Never invokes system FFmpeg executables and never fabricates participant identities.
"""

from __future__ import annotations

import logging
import time
from typing import Any

import numpy as np

from app.config import settings

logger = logging.getLogger("meetmind.diarization")

_pyannote_pipeline = None
ALLOWED_SPEAKER_MODES = {"auto", "single", "multi"}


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
        "silhouetteThreshold": settings.diarization_silhouette_threshold,
        "mergeCosineThreshold": settings.diarization_merge_cosine_threshold,
        "minTurnSeconds": settings.diarization_min_turn_seconds,
        "minSpeakerSeconds": settings.diarization_min_speaker_seconds,
        "ready": bool(
            settings.diarization_enabled
            and ((pyannote_installed and bool(settings.hf_token)) or sklearn_installed)
        ),
    }


def normalize_speaker_mode(mode: str | None, expected_speakers: int | None = None) -> str:
    cleaned = (mode or "auto").strip().lower()
    if cleaned not in ALLOWED_SPEAKER_MODES:
        cleaned = "auto"
    if expected_speakers is not None and int(expected_speakers) == 1 and cleaned == "auto":
        return "single"
    return cleaned


def _single_speaker_turns(samples: np.ndarray, sample_rate: int) -> list[dict]:
    """Emit continuous Speaker 1 turn(s) across voiced spans without clustering."""
    duration = round(max(0.1, float(samples.size) / max(1, sample_rate)), 3)
    if samples.size < int(0.4 * sample_rate):
        return []
    frame_len = max(160, int(0.25 * sample_rate))
    n_frames = samples.size // frame_len
    if n_frames == 0:
        return [{
            "speakerKey": "SPEAKER_01",
            "speakerLabel": "Speaker 1",
            "startTime": 0.0,
            "endTime": duration,
        }]

    trimmed = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(trimmed ** 2, axis=1))
    peak_ref = float(np.percentile(rms, 90))
    if peak_ref < 1e-4:
        return []
    speech_floor = max(2e-4, peak_ref * 0.08)

    turns: list[dict] = []
    for idx, val in enumerate(rms):
        if val < speech_floor:
            continue
        t0 = idx * 0.25
        t1 = min(duration, (idx + 1) * 0.25)
        if turns and t0 <= turns[-1]["endTime"] + 1.25:
            turns[-1]["endTime"] = round(t1, 3)
        else:
            turns.append({
                "speakerKey": "SPEAKER_01",
                "speakerLabel": "Speaker 1",
                "startTime": round(t0, 3),
                "endTime": round(t1, 3),
            })

    if not turns:
        return [{
            "speakerKey": "SPEAKER_01",
            "speakerLabel": "Speaker 1",
            "startTime": 0.0,
            "endTime": duration,
        }]
    return turns


def _mel_filterbank(sample_rate: int, n_fft: int, n_mels: int = 32, f_min: float = 90.0, f_max: float = 6800.0) -> np.ndarray:
    """Build a vectorized triangular Mel filterbank bounded to human speech frequencies."""
    f_high = min(f_max, sample_rate * 0.48)
    mel_min = 2595.0 * np.log10(1.0 + f_min / 700.0)
    mel_max = 2595.0 * np.log10(1.0 + f_high / 700.0)
    mel_pts = np.linspace(mel_min, mel_max, n_mels + 2)
    hz_pts = 700.0 * (10.0 ** (mel_pts / 2595.0) - 1.0)
    bins = np.floor((n_fft + 1) * hz_pts / sample_rate).astype(int)

    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(1, n_mels + 1):
        left, center, right = bins[m - 1], bins[m], bins[m + 1]
        if center <= left:
            center = left + 1
        if right <= center:
            right = center + 1
        for k in range(max(0, left), min(center, fb.shape[1])):
            fb[m - 1, k] = (k - left) / max(1, center - left)
        for k in range(max(0, center), min(right, fb.shape[1])):
            fb[m - 1, k] = (right - k) / max(1, right - center)
    return fb


def _extract_speaker_embeddings(
    samples: np.ndarray,
    sample_rate: int,
    window_s: float = 1.2,
    hop_s: float = 0.6,
) -> tuple[np.ndarray, list[tuple[float, float]]]:
    """Compute volume-invariant L2-normalized MFCC speaker vectors on active speech windows."""
    from scipy.fft import dct

    win_len = int(window_s * sample_rate)
    hop_len = int(hop_s * sample_rate)
    if samples.size < max(win_len, int(1.8 * sample_rate)):
        return np.empty((0, 0), dtype=np.float32), []

    n_fft = 512
    frame_step = max(80, int(0.015 * sample_rate))
    hamming = np.hamming(n_fft).astype(np.float32)
    fb = _mel_filterbank(sample_rate, n_fft=n_fft, n_mels=32)

    # Pre-emphasis suppresses low-frequency room hum and emphasizes vocal tract formants
    emphasized = np.append(samples[0], samples[1:] - 0.97 * samples[:-1]).astype(np.float32)

    # Global adaptive noise floor over 25 ms micro-frames
    micro_len = max(160, int(0.025 * sample_rate))
    n_micro = samples.size // micro_len
    if n_micro > 4:
        micro_rms = np.sqrt(np.mean(samples[: n_micro * micro_len].reshape(n_micro, micro_len) ** 2, axis=1))
        noise_floor = float(np.percentile(micro_rms, 15))
        speech_p90 = float(np.percentile(micro_rms, 90))
        # Cap noise multiplier by speech_p90 * 0.35 so continuous speech without silence is never gated out
        noise_gate = min(noise_floor * 2.2, speech_p90 * 0.35)
        frame_speech_thresh = max(1e-3, noise_gate, speech_p90 * 0.12)
    else:
        frame_speech_thresh = 1e-3

    vectors: list[np.ndarray] = []
    windows: list[tuple[float, float]] = []

    for start_idx in range(0, samples.size - win_len + 1, hop_len):
        raw_chunk = samples[start_idx : start_idx + win_len]
        # Gate silence & noise at micro-frame resolution rather than keeping noisy pauses
        m_count = raw_chunk.size // micro_len
        if m_count > 0:
            chunk_micro_rms = np.sqrt(np.mean(raw_chunk[: m_count * micro_len].reshape(m_count, micro_len) ** 2, axis=1))
            voiced_mask = chunk_micro_rms >= frame_speech_thresh
            voiced_ratio = float(np.mean(voiced_mask))
            if voiced_ratio < 0.30 or float(np.max(chunk_micro_rms)) < frame_speech_thresh * 1.2:
                continue
        elif float(np.sqrt(np.mean(raw_chunk ** 2))) < frame_speech_thresh:
            continue

        emph_chunk = emphasized[start_idx : start_idx + win_len]
        # Build framed view cleanly
        n_frames = max(0, (emph_chunk.size - n_fft) // frame_step + 1)
        if n_frames < 4:
            continue
        indices = np.arange(n_fft)[None, :] + (np.arange(n_frames)[:, None] * frame_step)
        frames = emph_chunk[indices] * hamming[None, :]
        spec = np.abs(np.fft.rfft(frames, n=n_fft, axis=1)) ** 2
        mel_e = np.log1p(spec @ fb.T)
        mfcc = dct(mel_e, type=2, axis=1, norm="ortho")

        # Keep c1..c14 (exclude c0 energy so mic loudness/distance does not split one speaker!)
        cep = mfcc[:, 1:15]
        # Temporal delta captures speaking cadence / formant transitions
        delta = np.diff(cep, axis=0, prepend=cep[:1])
        emb = np.concatenate([np.mean(cep, axis=0), np.std(cep, axis=0), np.mean(np.abs(delta), axis=0)])

        norm = float(np.linalg.norm(emb))
        if norm > 1e-8:
            vectors.append((emb / norm).astype(np.float32))
            windows.append((start_idx / sample_rate, (start_idx + win_len) / sample_rate))

    if not vectors:
        return np.empty((0, 0), dtype=np.float32), []
    return np.vstack(vectors), windows


def _merge_similar_clusters(
    embeddings: np.ndarray,
    labels: np.ndarray,
    merge_cosine_threshold: float,
    min_speaker_windows: int,
) -> np.ndarray:
    """Merge clusters caused by pitch/volume variance when cosine centroid similarity is high."""
    labels = labels.copy()
    while True:
        unique = sorted(set(int(x) for x in labels))
        if len(unique) <= 1:
            break

        centroids: dict[int, np.ndarray] = {}
        counts: dict[int, int] = {}
        for cid in unique:
            mask = labels == cid
            counts[cid] = int(np.sum(mask))
            c = np.mean(embeddings[mask], axis=0)
            n = float(np.linalg.norm(c))
            centroids[cid] = c / n if n > 1e-8 else c

        # First fold micro-clusters (< min_speaker_windows) into their closest speaker centroid
        smallest = min(unique, key=lambda cid: counts[cid])
        if counts[smallest] < min_speaker_windows:
            best_target = max(
                (cid for cid in unique if cid != smallest),
                key=lambda cid: float(np.dot(centroids[smallest], centroids[cid])),
            )
            labels[labels == smallest] = best_target
            continue

        # Next merge pairs of centroids whose vocal tract cosine similarity exceeds threshold
        best_pair = None
        best_sim = -1.0
        for i, c1 in enumerate(unique):
            for c2 in unique[i + 1 :]:
                sim = float(np.dot(centroids[c1], centroids[c2]))
                if sim > best_sim:
                    best_sim = sim
                    best_pair = (c1, c2)

        if best_pair and best_sim >= merge_cosine_threshold:
            keep, drop = best_pair
            labels[labels == drop] = keep
        else:
            break

    return labels


def _smooth_label_sequence(labels: np.ndarray, windows: list[tuple[float, float]], min_turn_seconds: float) -> np.ndarray:
    """Remove single-window flicker without flattening real speaker alternations."""
    if len(labels) < 3:
        return labels
    smoothed = labels.copy()
    # Single-step A-B-A flicker median smoothing
    for i in range(1, len(smoothed) - 1):
        if smoothed[i - 1] == smoothed[i + 1] and smoothed[i] != smoothed[i - 1]:
            smoothed[i] = smoothed[i - 1]

    # Merge ultra-short runs (< min_turn_seconds) cleanly
    if min_turn_seconds > 0 and len(set(smoothed)) > 1:
        i = 0
        while i < len(smoothed):
            j = i + 1
            while j < len(smoothed) and smoothed[j] == smoothed[i]:
                j += 1
            run_dur = windows[j - 1][1] - windows[i][0]
            if run_dur < min_turn_seconds:
                if i > 0 and j < len(smoothed):
                    replacement = smoothed[i - 1] if smoothed[i - 1] == smoothed[j] else smoothed[i - 1]
                    smoothed[i:j] = replacement
                elif i > 0:
                    smoothed[i:j] = smoothed[i - 1]
                elif j < len(smoothed):
                    smoothed[i:j] = smoothed[j]
            i = j
    return smoothed


def _run_pyannote(
    samples: np.ndarray,
    sample_rate: int,
    expected_speakers: int | None = None,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
) -> list[dict]:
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
    else:
        if min_speakers and min_speakers >= 1:
            kwargs["min_speakers"] = int(min_speakers)
        if max_speakers and max_speakers >= 1:
            kwargs["max_speakers"] = int(max_speakers)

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
    min_speakers: int | None = None,
    max_speakers: int | None = None,
    window_s: float = 1.2,
    hop_s: float = 0.6,
) -> list[dict]:
    """Volume-invariant MFCC cosine clustering with validated threshold and cluster merging."""
    from sklearn.cluster import AgglomerativeClustering
    from sklearn.metrics import silhouette_score

    embeddings, windows = _extract_speaker_embeddings(
        samples, sample_rate, window_s=window_s, hop_s=hop_s
    )
    if len(windows) < 2:
        return _single_speaker_turns(samples, sample_rate)

    # Mean-center utterance cepstra only across multi-window runs to reduce channel bias while keeping variance
    if len(windows) >= 6:
        centered = embeddings - np.mean(embeddings, axis=0, keepdims=True)
        norms = np.linalg.norm(centered, axis=1, keepdims=True)
        valid_norms = norms > 1e-8
        work_x = np.where(valid_norms, centered / np.maximum(norms, 1e-8), embeddings)
    else:
        work_x = embeddings

    explicit_count = expected_speakers if (expected_speakers and expected_speakers >= 1) else None
    if explicit_count is not None:
        n_clusters = min(int(explicit_count), len(windows))
        if n_clusters <= 1:
            labels = np.zeros(len(windows), dtype=int)
        else:
            labels = AgglomerativeClustering(
                n_clusters=n_clusters, metric="cosine", linkage="average"
            ).fit_predict(work_x)
    else:
        lo_k = max(2, int(min_speakers)) if (min_speakers and min_speakers >= 2) else 2
        hi_cap = int(max_speakers) if (max_speakers and max_speakers >= 1) else 5
        hi_k = min(hi_cap, len(windows) - 1)

        if len(windows) < 5 or hi_k < lo_k:
            labels = np.zeros(len(windows), dtype=int)
        else:
            best_k = 1
            best_score = -1.0
            best_labels = np.zeros(len(windows), dtype=int)
            for k in range(lo_k, hi_k + 1):
                cand = AgglomerativeClustering(
                    n_clusters=k, metric="cosine", linkage="average"
                ).fit_predict(work_x)
                if len(set(cand)) < 2:
                    continue
                score = float(silhouette_score(work_x, cand, metric="cosine"))
                if score > best_score:
                    best_score = score
                    best_k = k
                    best_labels = cand

            # Only split from 1 speaker when cosine silhouette clears validated threshold
            # (or user explicitly asked for min_speakers >= 2)
            force_multi = bool(min_speakers and min_speakers >= 2)
            if best_k > 1 and (best_score >= settings.diarization_silhouette_threshold or force_multi):
                rec_duration = windows[-1][1] - windows[0][0]
                eff_min_spk_sec = settings.diarization_min_speaker_seconds if rec_duration >= 30.0 else 1.2
                min_spk_windows = max(2, int(round(eff_min_spk_sec / hop_s)))
                labels = _merge_similar_clusters(
                    embeddings,
                    best_labels,
                    merge_cosine_threshold=settings.diarization_merge_cosine_threshold,
                    min_speaker_windows=1 if force_multi else min_spk_windows,
                )
                if force_multi and len(set(labels)) < lo_k:
                    labels = best_labels
            else:
                labels = np.zeros(len(windows), dtype=int)

    # Smooth only rapid transient flickers while preserving multi-speaker alternating turns
    min_turn = settings.diarization_min_turn_seconds if (len(windows) >= 8 and explicit_count is None) else 0.0
    labels = _smooth_label_sequence(labels, windows, min_turn_seconds=min_turn)

    cluster_order: dict[int, int] = {}
    turns: list[dict] = []
    for win_idx, (start_t, end_t) in enumerate(windows):
        raw_cluster = int(labels[win_idx])
        if raw_cluster not in cluster_order:
            cluster_order[raw_cluster] = len(cluster_order) + 1
        spk_num = cluster_order[raw_cluster]
        spk_key = f"SPEAKER_{spk_num:02d}"
        if turns and turns[-1]["speakerKey"] == spk_key and start_t <= turns[-1]["endTime"] + 0.75:
            turns[-1]["endTime"] = round(max(turns[-1]["endTime"], end_t), 3)
        else:
            turns.append({
                "speakerKey": spk_key,
                "speakerLabel": f"Speaker {spk_num}",
                "startTime": round(start_t, 3),
                "endTime": round(end_t, 3),
            })
    return turns


def diarize_audio(
    samples: np.ndarray,
    sample_rate: int = 16000,
    expected_speakers: int | None = None,
    speaker_mode: str | None = None,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
) -> dict:
    """Identify speaker turns from decoded audio samples.

    Supports speaker_mode in {'auto', 'single', 'multi'} plus exact/min/max bounds.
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
            "speakerMode": normalize_speaker_mode(speaker_mode, expected_speakers),
        }

    mode = normalize_speaker_mode(speaker_mode, expected_speakers)
    t0 = time.perf_counter()

    if mode == "single":
        turns = _single_speaker_turns(samples, sample_rate)
        return {
            "available": bool(turns),
            "engine": "single_speaker",
            "reason": None if turns else "Recording too short or quiet for speaker segmentation.",
            "turns": turns,
            "speakerCount": 1 if turns else 0,
            "speakerMode": "single",
            "latencySeconds": round(time.perf_counter() - t0, 3),
        }

    # Try Pyannote first only when actually installed and HF_TOKEN is explicitly provided.
    import importlib.util
    if settings.hf_token and importlib.util.find_spec("pyannote.audio") is not None:
        try:
            turns = _run_pyannote(
                samples,
                sample_rate,
                expected_speakers=expected_speakers,
                min_speakers=min_speakers,
                max_speakers=max_speakers,
            )
            speakers = {t["speakerKey"] for t in turns}
            return {
                "available": True,
                "engine": "pyannote",
                "reason": None,
                "turns": turns,
                "speakerCount": len(speakers),
                "speakerMode": mode,
                "latencySeconds": round(time.perf_counter() - t0, 3),
            }
        except Exception as exc:
            logger.warning("Pyannote diarization failed, falling back to CPU MFCC: %s", exc)

    # Volume-invariant acoustic MFCC cosine clustering fallback
    try:
        turns = _run_acoustic_diarization(
            samples,
            sample_rate,
            expected_speakers=expected_speakers,
            min_speakers=min_speakers,
            max_speakers=max_speakers,
        )
        if not turns:
            return {
                "available": False,
                "engine": "acoustic_mfcc",
                "reason": "Recording too short or quiet for speaker segmentation.",
                "turns": [],
                "speakerCount": 0,
                "speakerMode": mode,
                "latencySeconds": round(time.perf_counter() - t0, 3),
            }
        speakers = {t["speakerKey"] for t in turns}
        return {
            "available": True,
            "engine": "acoustic_mfcc",
            "reason": None if settings.hf_token else "Using CPU MFCC cosine clustering (set HF_TOKEN for Pyannote 3.1).",
            "turns": turns,
            "speakerCount": len(speakers),
            "speakerMode": mode,
            "latencySeconds": round(time.perf_counter() - t0, 3),
        }
    except Exception as exc:
        return {
            "available": False,
            "engine": None,
            "reason": f"Speaker diarization unavailable: {exc}",
            "turns": [],
            "speakerCount": 0,
            "speakerMode": mode,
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
