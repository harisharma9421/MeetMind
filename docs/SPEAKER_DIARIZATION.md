# MeetMind 2.0 — Speaker Diarization Architecture

## Root Cause Resolution & Improved Pipeline (`ai-service/app/services/diarization_service.py`)

Previously, the acoustic fallback extracted 16 linear STFT bins paired with unnormalized RMS volume (`rms`) and zero-crossing rate (`zcr`), gated silence at the 25th energy percentile, and clustered with `silhouette_score > 0.18` — causing single-speaker intonation or volume changes to over-split into 2–3 false speakers.

The upgraded diarizer operates on `16 kHz` mono waveforms (`np.ndarray`) without FFmpeg subprocesses:

1. **Speaker Count Modes (`auto`, `single`, `multi`):**
   - `single`: Fast path (`engine="single_speaker"`) skips multi-speaker clustering, assigns all active voiced segments to `Speaker 1`, and preserves transcript timestamps (`0.018s` on an `8m 18s` MP4).
   - `auto` *(default)* & `multi` (`expected_speakers`, `min_speakers`, `max_speakers`): Uses Pyannote 3.1 when installed and `HF_TOKEN` is configured, or the calibrated CPU MFCC pipeline below.
2. **Volume-Invariant MFCC Embeddings & Noise Gating:**
   - Computes 32-band Mel filterbank log energies (`90–6800 Hz`) with pre-emphasis and DCT (`c1..c14` + standard deviation + delta cadence, excluding `c0` loudness).
   - Caps noise-floor gating against `speech_p90 * 0.35` so continuous speech without long pauses is retained while silent frames are filtered.
3. **Cosine Clustering, Duration Guard & Merging:**
   - Clusters via `AgglomerativeClustering(metric="cosine", linkage="average")` guarded by `DIARIZATION_SILHOUETTE_THRESHOLD=0.31`, folds micro-clusters (`< DIARIZATION_MIN_SPEAKER_SECONDS=2.25s`), merges over-split clusters exceeding `DIARIZATION_MERGE_COSINE_THRESHOLD=0.93`, and smooths transient flickers (`DIARIZATION_MIN_TURN_SECONDS=1.0s`).

## Manual Correction & Editing

- **Merge Speakers (`POST /api/meetings/:id/speakers/merge`):** Atomically reassigns segments from selected source speakers to a target speaker, removes redundant `speakers` entries, resyncs transcript text (`syncFullTranscriptFromSegments`), and updates ChromaDB metadata without retranscribing.
- **Inline Reassignment & Rename:** Users can reassign individual segments (`PUT /api/meetings/:id/segments/:segmentId`), rename speakers (`PUT /api/meetings/:id/speakers/:speakerId`), or re-run diarization in `Auto`, `Single`, or exact-count mode.
