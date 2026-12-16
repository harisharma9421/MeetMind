"""Speaker diarization service operating directly on decoded 16 kHz mono waveforms.

Backends & Modes:
1. `single` mode: fast path emitting Speaker 1 across active speech segments (`single_speaker`).
2. Pyannote.audio (`pyannote/speaker-diarization-3.1`) when installed and HF_TOKEN is configured.
3. Pretrained WeSpeaker ResNet34-LM INT8 ONNX (`onnx-community/wespeaker-voxceleb-resnet34-LM`)
   using already-installed `onnxruntime` + NumPy Kaldi 80-bin Fbank (zero FFmpeg CLI, ~6.4 MB INT8).
4. Volume-invariant acoustic MFCC cosine clustering fallback when offline without cached ONNX weights.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import threading
import time
from typing import Any

import numpy as np

from app.config import settings

logger = logging.getLogger("meetmind.diarization")

_pyannote_pipeline = None
_wespeaker_lock = threading.Lock()
_wespeaker_session = None
_wespeaker_load_failed = False

ALLOWED_SPEAKER_MODES = {"auto", "single", "multi", "exact", "range"}

# Precomputed Mel filterbank cache per (sample_rate, n_fft, n_mels, f_min, f_max)
_MEL_FB_CACHE: dict[tuple[int, int, int, float, float], np.ndarray] = {}


def _check_wespeaker_cached() -> str | None:
    """Return local path to cached WeSpeaker ONNX file without triggering network if offline."""
    try:
        from huggingface_hub import hf_hub_download

        for filename in ("onnx/model.onnx", "onnx/model_int8.onnx"):
            try:
                return hf_hub_download(
                    settings.diarization_embedding_model,
                    filename,
                    local_files_only=True,
                )
            except Exception:
                continue
    except Exception:
        return None
    return None


def _get_wespeaker_session():
    """Thread-safe lazy loader for cached WeSpeaker ONNX Runtime CPU session."""
    global _wespeaker_session, _wespeaker_load_failed
    if _wespeaker_session is not None:
        return _wespeaker_session
    if _wespeaker_load_failed:
        return None

    with _wespeaker_lock:
        if _wespeaker_session is not None:
            return _wespeaker_session
        if _wespeaker_load_failed:
            return None
        try:
            import onnxruntime as ort
            from huggingface_hub import hf_hub_download

            os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
            onnx_path = _check_wespeaker_cached()
            if onnx_path is None:
                for filename in ("onnx/model.onnx", "onnx/model_int8.onnx"):
                    try:
                        onnx_path = hf_hub_download(
                            settings.diarization_embedding_model,
                            filename,
                        )
                        break
                    except Exception:
                        continue
            if not onnx_path:
                _wespeaker_load_failed = True
                return None

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, min(4, settings.whisper_cpu_threads))
            opts.inter_op_num_threads = 1
            _wespeaker_session = ort.InferenceSession(
                onnx_path,
                sess_options=opts,
                providers=["CPUExecutionProvider"],
            )
            logger.info("Loaded WeSpeaker ONNX speaker embedder: %s", onnx_path)
            return _wespeaker_session
        except Exception as exc:
            logger.warning("WeSpeaker ONNX initialization failed, falling back to CPU MFCC: %s", exc)
            _wespeaker_load_failed = True
            return None


def diarization_status() -> dict:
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

    ort_installed = False
    try:
        ort_installed = importlib.util.find_spec("onnxruntime") is not None
    except Exception:
        ort_installed = False

    wespeaker_cached = bool(_wespeaker_session is not None or _check_wespeaker_cached())

    return {
        "enabled": settings.diarization_enabled,
        "defaultMode": settings.diarization_mode,
        "pyannoteInstalled": pyannote_installed,
        "hfTokenConfigured": bool(settings.hf_token),
        "pyannoteModel": settings.diarization_model,
        "wespeakerAvailable": bool(ort_installed and sklearn_installed),
        "wespeakerCached": wespeaker_cached,
        "wespeakerModel": settings.diarization_embedding_model,
        "acousticFallbackAvailable": sklearn_installed,
        "silhouetteThreshold": settings.diarization_silhouette_threshold,
        "mergeCosineThreshold": settings.diarization_merge_cosine_threshold,
        "minTurnSeconds": settings.diarization_min_turn_seconds,
        "minSpeakerSeconds": settings.diarization_min_speaker_seconds,
        "ready": bool(
            settings.diarization_enabled
            and ((pyannote_installed and bool(settings.hf_token)) or (ort_installed and sklearn_installed) or sklearn_installed)
        ),
    }


def normalize_speaker_mode(mode: str | None, expected_speakers: int | None = None) -> str:
    cleaned = (mode or settings.diarization_mode or "auto").strip().lower()
    if cleaned not in ALLOWED_SPEAKER_MODES:
        cleaned = "auto"
    if cleaned in ("exact", "range"):
        if cleaned == "exact" and expected_speakers is not None and int(expected_speakers) == 1:
            return "single"
        return "multi"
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
    speech_floor = max(2e-4, peak_ref * 0.05)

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


def _kaldi_fbank_fb(sample_rate: int, n_fft: int = 512, n_mels: int = 80, f_min: float = 20.0, f_max: float = 7600.0) -> np.ndarray:
    key = (sample_rate, n_fft, n_mels, f_min, f_max)
    if key in _MEL_FB_CACHE:
        return _MEL_FB_CACHE[key]
    f_high = min(f_max, sample_rate * 0.49)
    m0 = 1127.0 * np.log(1.0 + f_min / 700.0)
    m1 = 1127.0 * np.log(1.0 + f_high / 700.0)
    pts = 700.0 * (np.exp(np.linspace(m0, m1, n_mels + 2) / 1127.0) - 1.0)
    fft_freqs = np.linspace(0.0, sample_rate / 2.0, n_fft // 2 + 1)
    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(1, n_mels + 1):
        lo, c, hi = pts[m - 1], pts[m], pts[m + 1]
        up = (fft_freqs - lo) / max(1e-6, c - lo)
        dn = (hi - fft_freqs) / max(1e-6, hi - c)
        fb[m - 1] = np.maximum(0.0, np.minimum(up, dn))
    _MEL_FB_CACHE[key] = fb
    return fb


def _compute_kaldi_fbank(chunk: np.ndarray, sample_rate: int = 16000, n_mels: int = 80) -> np.ndarray:
    win = max(160, int(0.025 * sample_rate))
    hop = max(80, int(0.010 * sample_rate))
    n_fft = 512
    n_frames = 1 + max(0, (chunk.size - win) // hop)
    if n_frames < 4:
        return np.empty((0, n_mels), dtype=np.float32)

    idx = np.arange(win)[None, :] + (np.arange(n_frames)[:, None] * hop)
    frames = chunk[idx].astype(np.float32)
    frames -= frames.mean(axis=1, keepdims=True)
    frames[:, 1:] -= 0.97 * frames[:, :-1]
    frames[:, 0] *= 0.03
    frames *= np.hamming(win).astype(np.float32)[None, :]

    pow_spec = np.abs(np.fft.rfft(frames, n=n_fft, axis=1)) ** 2
    fb = _kaldi_fbank_fb(sample_rate, n_fft=n_fft, n_mels=n_mels)
    feats = np.log(np.maximum(pow_spec @ fb.T, 1e-6)).astype(np.float32)
    feats -= feats.mean(axis=0, keepdims=True)
    return feats


def _select_active_windows(
    samples: np.ndarray,
    sample_rate: int,
    win_s: float,
    hop_s: float,
) -> tuple[list[np.ndarray], list[tuple[float, float]]]:
    """Identify active voiced windows without filtering out genuine quiet speakers."""
    win_len = int(win_s * sample_rate)
    hop_len = int(hop_s * sample_rate)
    if samples.size < max(win_len, int(1.4 * sample_rate)):
        return [], []

    micro_len = max(160, int(0.025 * sample_rate))
    n_micro = samples.size // micro_len
    if n_micro > 4:
        micro_rms = np.sqrt(np.mean(samples[: n_micro * micro_len].reshape(n_micro, micro_len) ** 2, axis=1))
        noise_floor = float(np.percentile(micro_rms, 12))
        speech_p90 = float(np.percentile(micro_rms, 90))
        # Preserve quiet speakers well below dominant peak while rejecting true silence
        noise_gate = min(noise_floor * 1.8, speech_p90 * 0.12)
        frame_speech_thresh = max(2e-4, noise_gate, speech_p90 * 0.01)
    else:
        frame_speech_thresh = 5e-4

    chunks: list[np.ndarray] = []
    windows: list[tuple[float, float]] = []
    for start_idx in range(0, samples.size - win_len + 1, hop_len):
        raw_chunk = samples[start_idx : start_idx + win_len]
        m_count = raw_chunk.size // micro_len
        if m_count > 0:
            chunk_micro_rms = np.sqrt(np.mean(raw_chunk[: m_count * micro_len].reshape(m_count, micro_len) ** 2, axis=1))
            if float(np.mean(chunk_micro_rms >= frame_speech_thresh)) < 0.25:
                continue
            if float(np.max(chunk_micro_rms)) < frame_speech_thresh * 1.1:
                continue
        elif float(np.sqrt(np.mean(raw_chunk ** 2))) < frame_speech_thresh:
            continue

        chunks.append(raw_chunk)
        windows.append((start_idx / sample_rate, (start_idx + win_len) / sample_rate))

    return chunks, windows


def _extract_wespeaker_embeddings(
    samples: np.ndarray,
    sample_rate: int,
    sess,
    win_s: float = 1.4,
    hop_s: float | None = None,
) -> tuple[np.ndarray, list[tuple[float, float]]]:
    dur = float(samples.size) / max(1, sample_rate)
    if hop_s is None:
        if dur > 1200.0:
            hop_s = 1.4
        elif dur > 300.0:
            hop_s = 1.0
        else:
            hop_s = 0.7

    chunks, windows = _select_active_windows(samples, sample_rate, win_s=win_s, hop_s=hop_s)
    if not chunks:
        return np.empty((0, 0), dtype=np.float32), []

    fb_list = [_compute_kaldi_fbank(ch, sample_rate=sample_rate) for ch in chunks]
    valid = [(fb, w) for fb, w in zip(fb_list, windows) if fb.shape[0] >= 9]
    if not valid:
        return np.empty((0, 0), dtype=np.float32), []

    x = np.stack([item[0] for item in valid], axis=0)
    kept_windows = [item[1] for item in valid]
    in_name = sess.get_inputs()[0].name
    batches = [sess.run(None, {in_name: x[i : i + 64]})[0] for i in range(0, len(x), 64)]
    embs = np.vstack(batches).astype(np.float32)
    norms = np.linalg.norm(embs, axis=1, keepdims=True)
    embs = embs / np.maximum(norms, 1e-8)
    return embs, kept_windows


def _mel_filterbank(sample_rate: int, n_fft: int, n_mels: int = 32, f_min: float = 90.0, f_max: float = 6800.0) -> np.ndarray:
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
    window_s: float = 1.4,
    hop_s: float = 0.7,
) -> tuple[np.ndarray, list[tuple[float, float]]]:
    """Compute volume-invariant L2-normalized MFCC speaker vectors on active speech windows."""
    from scipy.fft import dct

    chunks, windows = _select_active_windows(samples, sample_rate, win_s=window_s, hop_s=hop_s)
    if not chunks:
        return np.empty((0, 0), dtype=np.float32), []

    n_fft = 512
    frame_step = max(80, int(0.015 * sample_rate))
    hamming = np.hamming(n_fft).astype(np.float32)
    fb = _mel_filterbank(sample_rate, n_fft=n_fft, n_mels=32)

    vectors: list[np.ndarray] = []
    kept_windows: list[tuple[float, float]] = []

    for raw_chunk, win_span in zip(chunks, windows):
        emph_chunk = np.append(raw_chunk[0], raw_chunk[1:] - 0.97 * raw_chunk[:-1]).astype(np.float32)
        n_frames = max(0, (emph_chunk.size - n_fft) // frame_step + 1)
        if n_frames < 4:
            continue
        indices = np.arange(n_fft)[None, :] + (np.arange(n_frames)[:, None] * frame_step)
        frames = emph_chunk[indices] * hamming[None, :]
        spec = np.abs(np.fft.rfft(frames, n=n_fft, axis=1)) ** 2
        mel_e = np.log1p(spec @ fb.T)
        mfcc = dct(mel_e, type=2, axis=1, norm="ortho")

        cep = mfcc[:, 1:15]
        delta = np.diff(cep, axis=0, prepend=cep[:1])
        emb = np.concatenate([np.mean(cep, axis=0), np.std(cep, axis=0), np.mean(np.abs(delta), axis=0)])

        norm = float(np.linalg.norm(emb))
        if norm > 1e-8:
            vectors.append((emb / norm).astype(np.float32))
            kept_windows.append(win_span)

    if not vectors:
        return np.empty((0, 0), dtype=np.float32), []
    return np.vstack(vectors), kept_windows


def _merge_similar_clusters(
    embeddings: np.ndarray,
    labels: np.ndarray,
    merge_cosine_threshold: float,
    min_speaker_windows: int,
    min_clusters: int = 1,
) -> np.ndarray:
    """Merge clusters caused by minor acoustic variation while preserving distinct speakers."""
    labels = labels.copy()
    while True:
        unique = sorted(set(int(x) for x in labels))
        if len(unique) <= max(1, min_clusters):
            break

        centroids: dict[int, np.ndarray] = {}
        counts: dict[int, int] = {}
        for cid in unique:
            mask = labels == cid
            counts[cid] = int(np.sum(mask))
            c = np.mean(embeddings[mask], axis=0)
            n = float(np.linalg.norm(c))
            centroids[cid] = c / n if n > 1e-8 else c

        smallest = min(unique, key=lambda cid: counts[cid])
        if counts[smallest] < min_speaker_windows:
            best_target = max(
                (cid for cid in unique if cid != smallest),
                key=lambda cid: float(np.dot(centroids[smallest], centroids[cid])),
            )
            labels[labels == smallest] = best_target
            continue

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
    if len(labels) < 3:
        return labels
    smoothed = labels.copy()
    for i in range(1, len(smoothed) - 1):
        if smoothed[i - 1] == smoothed[i + 1] and smoothed[i] != smoothed[i - 1]:
            smoothed[i] = smoothed[i - 1]

    if min_turn_seconds > 0 and len(set(smoothed)) > 1:
        i = 0
        while i < len(smoothed):
            j = i + 1
            while j < len(smoothed) and smoothed[j] == smoothed[i]:
                j += 1
            run_dur = windows[j - 1][1] - windows[i][0]
            if run_dur < min_turn_seconds:
                if i > 0:
                    smoothed[i:j] = smoothed[i - 1]
                elif j < len(smoothed):
                    smoothed[i:j] = smoothed[j]
            i = j
    return smoothed


def _cluster_embeddings(
    embeddings: np.ndarray,
    windows: list[tuple[float, float]],
    *,
    expected_speakers: int | None,
    min_speakers: int | None,
    max_speakers: int | None,
    silhouette_threshold: float,
    merge_cosine_threshold: float,
    min_turn_seconds: float,
) -> tuple[np.ndarray, int]:
    """Globally cluster speech embeddings with landmark scaling for ultra-long recordings."""
    from sklearn.cluster import AgglomerativeClustering
    from sklearn.metrics import silhouette_score

    n_total = len(windows)
    # Global clustering up to 2400 landmark windows (prevents memory/time explosion on 2hr+ audio without chunk drift)
    if n_total > 2400:
        fit_idx = np.linspace(0, n_total - 1, 2400, dtype=int)
        fit_x = embeddings[fit_idx]
    else:
        fit_idx = None
        fit_x = embeddings

    explicit_count = expected_speakers if (expected_speakers and expected_speakers >= 1) else None
    force_multi = bool(min_speakers and min_speakers >= 2)

    if explicit_count is not None:
        n_clusters = min(int(explicit_count), len(fit_x))
        if n_clusters <= 1:
            fit_labels = np.zeros(len(fit_x), dtype=int)
        else:
            fit_labels = AgglomerativeClustering(
                n_clusters=n_clusters, metric="cosine", linkage="complete"
            ).fit_predict(fit_x)
        raw_count = len(set(fit_labels))
    else:
        lo_k = max(2, int(min_speakers)) if force_multi else 2
        hi_cap = int(max_speakers) if (max_speakers and max_speakers >= 1) else 6
        default_hi = max(lo_k, len(fit_x) // 5) if len(fit_x) >= 10 else max(lo_k, len(fit_x) // 3)
        hi_k = min(hi_cap, int(max_speakers) if (max_speakers and max_speakers >= 1) else default_hi)
        if len(fit_x) < 6 and hi_k >= len(fit_x):
            hi_k = len(fit_x) - 1

        if len(fit_x) < 5 or hi_k < lo_k:
            fit_labels = np.zeros(len(fit_x), dtype=int)
            raw_count = 1
        else:
            min_cluster_win = 2 if (force_multi and len(fit_x) >= 2 * lo_k + 1) else (1 if force_multi else max(2, min(12, int(round(0.022 * len(fit_x))))))
            best_k = 1
            best_score = -1.0
            best_labels = np.zeros(len(fit_x), dtype=int)

            for k in range(lo_k, hi_k + 1):
                cand = AgglomerativeClustering(
                    n_clusters=k, metric="cosine", linkage="complete"
                ).fit_predict(fit_x)
                counts = [int(np.sum(cand == cid)) for cid in set(cand)]
                if len(counts) < 2 or min(counts) < min_cluster_win:
                    continue
                score = float(silhouette_score(fit_x, cand, metric="cosine"))
                if score > best_score:
                    best_score = score
                    best_k = k
                    best_labels = cand

            if force_multi and best_k == 1:
                # Retry without minimum-cluster-size rejection if audio is very short
                for k in range(lo_k, hi_k + 1):
                    cand = AgglomerativeClustering(
                        n_clusters=k, metric="cosine", linkage="complete"
                    ).fit_predict(fit_x)
                    if len(set(cand)) >= lo_k:
                        score = float(silhouette_score(fit_x, cand, metric="cosine"))
                        if score > best_score:
                            best_score = score
                            best_k = k
                            best_labels = cand

            raw_count = best_k
            if best_k > 1 and (best_score >= silhouette_threshold or force_multi):
                fit_labels = _merge_similar_clusters(
                    fit_x,
                    best_labels,
                    merge_cosine_threshold=merge_cosine_threshold,
                    min_speaker_windows=min_cluster_win,
                    min_clusters=(lo_k if force_multi else 1),
                )
            elif force_multi:
                fit_labels = AgglomerativeClustering(
                    n_clusters=min(lo_k, len(fit_x)), metric="cosine", linkage="complete"
                ).fit_predict(fit_x)
                raw_count = len(set(fit_labels))
            else:
                fit_labels = np.zeros(len(fit_x), dtype=int)

    if fit_idx is not None:
        unique_fit = sorted(set(int(x) for x in fit_labels))
        if len(unique_fit) <= 1:
            labels = np.zeros(n_total, dtype=int)
        else:
            centroids = []
            for cid in unique_fit:
                c = np.mean(fit_x[fit_labels == cid], axis=0)
                n = float(np.linalg.norm(c))
                centroids.append(c / n if n > 1e-8 else c)
            centroid_mat = np.vstack(centroids)
            sims = embeddings @ centroid_mat.T
            best_pos = np.argmax(sims, axis=1)
            labels = np.array([unique_fit[p] for p in best_pos], dtype=int)
    else:
        labels = fit_labels

    required_min = min(
        n_total,
        explicit_count if explicit_count is not None else (lo_k if force_multi else 1),
    )
    apply_turn_smooth = min_turn_seconds if (n_total >= 8 and explicit_count is None) else 0.0
    smoothed = _smooth_label_sequence(labels, windows, min_turn_seconds=apply_turn_smooth)
    if len(set(int(x) for x in smoothed)) < required_min <= len(set(int(x) for x in labels)):
        smoothed = labels
    return smoothed, raw_count


def _labels_to_turns(labels: np.ndarray, windows: list[tuple[float, float]]) -> list[dict]:
    cluster_order: dict[int, int] = {}
    turns: list[dict] = []
    for win_idx, (start_t, end_t) in enumerate(windows):
        raw_cluster = int(labels[win_idx])
        if raw_cluster not in cluster_order:
            cluster_order[raw_cluster] = len(cluster_order) + 1
        spk_num = cluster_order[raw_cluster]
        spk_key = f"SPEAKER_{spk_num:02d}"
        if turns and turns[-1]["speakerKey"] == spk_key and start_t <= turns[-1]["endTime"] + 0.85:
            turns[-1]["endTime"] = round(max(turns[-1]["endTime"], end_t), 3)
        else:
            turns.append({
                "speakerKey": spk_key,
                "speakerLabel": f"Speaker {spk_num}",
                "startTime": round(start_t, 3),
                "endTime": round(end_t, 3),
            })
    return turns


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
    window_s: float = 1.4,
    hop_s: float = 0.7,
    prefer_neural: bool = True,
) -> tuple[list[dict], str, int]:
    """Run pretrained WeSpeaker ONNX d-vector clustering with MFCC fallback."""
    sess = _get_wespeaker_session() if prefer_neural else None
    if sess is not None:
        embeddings, windows = _extract_wespeaker_embeddings(samples, sample_rate, sess)
        if len(windows) < 2:
            single = _single_speaker_turns(samples, sample_rate)
            return single, "wespeaker_onnx", (1 if single else 0)
        labels, raw_count = _cluster_embeddings(
            embeddings,
            windows,
            expected_speakers=expected_speakers,
            min_speakers=min_speakers,
            max_speakers=max_speakers,
            silhouette_threshold=settings.diarization_silhouette_threshold,
            merge_cosine_threshold=settings.diarization_merge_cosine_threshold,
            min_turn_seconds=settings.diarization_min_turn_seconds,
        )
        turns = _labels_to_turns(labels, windows)
        return turns, "wespeaker_onnx", raw_count

    # Offline / test MFCC fallback (no mean centering across windows so multi-speaker cosine separation holds)
    embeddings, windows = _extract_speaker_embeddings(
        samples, sample_rate, window_s=window_s, hop_s=hop_s
    )
    if len(windows) < 2:
        single = _single_speaker_turns(samples, sample_rate)
        return single, "acoustic_mfcc", (1 if single else 0)

    labels, raw_count = _cluster_embeddings(
        embeddings,
        windows,
        expected_speakers=expected_speakers,
        min_speakers=min_speakers,
        max_speakers=max_speakers,
        silhouette_threshold=settings.diarization_mfcc_silhouette_threshold,
        merge_cosine_threshold=settings.diarization_mfcc_merge_cosine_threshold,
        min_turn_seconds=settings.diarization_min_turn_seconds,
    )
    return _labels_to_turns(labels, windows), "acoustic_mfcc", raw_count


def diarize_audio(
    samples: np.ndarray,
    sample_rate: int = 16000,
    expected_speakers: int | None = None,
    speaker_mode: str | None = None,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
) -> dict:
    """Identify speaker turns from decoded audio samples."""
    exp_spk = expected_speakers if expected_speakers is not None else settings.diarization_expected_speakers
    min_spk = min_speakers if min_speakers is not None else settings.diarization_min_speakers
    max_spk = max_speakers if max_speakers is not None else settings.diarization_max_speakers

    mode = normalize_speaker_mode(speaker_mode, exp_spk)
    if not settings.diarization_enabled:
        return {
            "available": False,
            "status": "unavailable",
            "engine": None,
            "reason": "Speaker diarization is disabled in configuration.",
            "turns": [],
            "speakerCount": 0,
            "speakerCountRaw": 0,
            "speakerMode": mode,
        }

    t0 = time.perf_counter()

    if mode == "single":
        turns = _single_speaker_turns(samples, sample_rate)
        return {
            "available": bool(turns),
            "status": "single_speaker" if turns else "unavailable",
            "engine": "single_speaker",
            "reason": None if turns else "Recording too short or quiet for speaker segmentation.",
            "turns": turns,
            "speakerCount": 1 if turns else 0,
            "speakerCountRaw": 1 if turns else 0,
            "speakerMode": "single",
            "latencySeconds": round(time.perf_counter() - t0, 3),
        }

    if settings.hf_token and importlib.util.find_spec("pyannote.audio") is not None:
        try:
            turns = _run_pyannote(
                samples,
                sample_rate,
                expected_speakers=exp_spk,
                min_speakers=min_spk,
                max_speakers=max_spk,
            )
            speakers = {t["speakerKey"] for t in turns}
            return {
                "available": True,
                "status": "completed",
                "engine": "pyannote",
                "reason": None,
                "turns": turns,
                "speakerCount": len(speakers),
                "speakerCountRaw": len(speakers),
                "speakerMode": mode,
                "latencySeconds": round(time.perf_counter() - t0, 3),
            }
        except Exception as exc:
            logger.warning("Pyannote diarization failed, falling back to WeSpeaker ONNX/MFCC: %s", exc)

    try:
        turns, engine_name, raw_count = _run_acoustic_diarization(
            samples,
            sample_rate,
            expected_speakers=exp_spk,
            min_speakers=min_spk,
            max_speakers=max_spk,
        )
        if not turns:
            return {
                "available": False,
                "status": "unavailable",
                "engine": engine_name,
                "reason": "Recording contained insufficient voiced speech for speaker segmentation.",
                "turns": [],
                "speakerCount": 0,
                "speakerCountRaw": 0,
                "speakerMode": mode,
                "latencySeconds": round(time.perf_counter() - t0, 3),
            }
        speakers = {t["speakerKey"] for t in turns}
        return {
            "available": True,
            "status": "completed",
            "engine": engine_name,
            "reason": (
                None
                if engine_name == "wespeaker_onnx"
                else "Using CPU MFCC fallback (WeSpeaker ONNX or Pyannote not loaded)."
            ),
            "turns": turns,
            "speakerCount": len(speakers),
            "speakerCountRaw": raw_count,
            "speakerMode": mode,
            "latencySeconds": round(time.perf_counter() - t0, 3),
        }
    except Exception as exc:
        logger.exception("Speaker diarization failed")
        return {
            "available": False,
            "status": "failed",
            "engine": None,
            "reason": f"Speaker diarization failed: {exc}",
            "turns": [],
            "speakerCount": 0,
            "speakerCountRaw": 0,
            "speakerMode": mode,
            "latencySeconds": round(time.perf_counter() - t0, 3),
        }


def align_speakers_with_segments(segments: list[dict], turns: list[dict]) -> list[dict]:
    """Attach the speaker with maximum cumulative temporal overlap to each transcript segment."""
    if not turns:
        return [
            {**seg, "speakerKey": None, "speakerLabel": None}
            for seg in segments
        ]

    turn_label_by_key = {str(t["speakerKey"]): t.get("speakerLabel") or str(t["speakerKey"]) for t in turns}
    aligned: list[dict] = []

    for seg in segments:
        s0 = float(seg.get("startTime", 0.0))
        s1 = float(seg.get("endTime", s0))

        overlap_by_spk: dict[str, float] = {}
        for turn in turns:
            t0 = float(turn["startTime"])
            t1 = float(turn["endTime"])
            ov = min(s1, t1) - max(s0, t0)
            if ov > 0.0:
                k = str(turn["speakerKey"])
                overlap_by_spk[k] = overlap_by_spk.get(k, 0.0) + ov

        best_key: str | None = None
        if overlap_by_spk:
            best_key = max(overlap_by_spk.items(), key=lambda item: item[1])[0]
        else:
            mid = 0.5 * (s0 + s1)
            nearest = min(
                turns,
                key=lambda t: min(abs(mid - float(t["startTime"])), abs(mid - float(t["endTime"]))),
            )
            dist = min(abs(mid - float(nearest["startTime"])), abs(mid - float(nearest["endTime"])))
            if dist <= 5.0:
                best_key = str(nearest["speakerKey"])

        aligned.append({
            **seg,
            "speakerKey": best_key,
            "speakerLabel": turn_label_by_key.get(best_key) if best_key else None,
        })

    return aligned
