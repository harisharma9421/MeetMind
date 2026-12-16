# MeetMind 2.0 — Speaker Diarization Architecture

## Root Cause Resolution & Upgraded Pipeline (`ai-service/app/services/diarization_service.py`)

Earlier acoustic diarization suffered two opposite regressions:
1. Unnormalized spectral/volume features split single-speaker clips into 2–3 false speakers on pitch or volume variations.
2. Utterance-level mean-centering + `0.31` MFCC silhouette threshold collapsed genuine multi-speaker meetings (`57-min Project Management`, AMI) down to `speakerCount = 1`.

The upgraded CPU-compatible neural pipeline operates directly on PyAV-decoded `16 kHz` mono `float32` waveforms (`np.ndarray`, zero system FFmpeg executables):

1. **Pretrained Speaker Embedding Model (`WeSpeaker ResNet34-LM` ONNX):**
   - Primary CPU embedder: `onnx-community/wespeaker-voxceleb-resnet34-LM` (`onnx/model.onnx`, `25.31 MB` fp32 selected over `model_int8.onnx` after AVX2 CPU benchmarking showed fp32 runs 11× faster: `1.92s` vs ~21s scaled / `47–73s` vs `186.8s`), extracting L2-normalized `256-D` speaker embeddings from Kaldi `80-bin` log Mel filterbanks on `1.4s` windows (`0.7s–1.4s` adaptive hop).
   - Retains `Pyannote.audio` (`HF_TOKEN`) when explicitly configured and an un-centered `32-bin` MFCC acoustic fallback (`acoustic_mfcc`) if neural initialization fails.
   - Quiet-speaker energy floor (`max(2e-4, min(noise_floor * 1.8, speech_p90 * 0.12), speech_p90 * 0.01)`) rejects true silence without erasing speakers `-34 dB` quieter than the dominant voice.

2. **Speaker Count Modes (`auto`, `single`, `exact`, `range`):**
   - `auto` *(default)*: Global landmark agglomerative clustering (`cosine` distance, `complete` linkage, max `2,400` landmarks for `2hr+` recordings) with silhouette threshold (`0.22`), calibrated centroid cosine merge (`0.68`), minimum valid cluster size guard (`min(12, max(2, 2.2% of windows))`), and short-turn smoothing (`2.1s`).
   - `single`: Fast path (`engine="single_speaker"`) skips clustering, assigns active voiced speech to `Speaker 1`, and preserves exact transcript timestamps.
   - `exact` (`speaker_mode="exact"` / `"multi"` + `expected_speakers`): Clusters directly to the requested number of speakers without collapsing below target count.
   - `range` (`speaker_mode="range"` / `"multi"` + `min_speakers`, `max_speakers`): Searches `k` within `[min_speakers, max_speakers]` and prevents smoothing/merging from dropping below `min_speakers`.

3. **Explicit Failure Reporting & Segment Alignment:**
   - Every response returns `status` (`completed`, `single_speaker`, `unavailable`, `failed`) and `speakerCountRaw` — never silently inventing `Speaker 1` on error.
   - `align_speakers_with_segments()` accumulates total overlapping milliseconds per speaker across all turns inside each transcript segment instead of picking only the single widest partial turn, then prunes unused `speakers` rows atomically (`backend/models/meetingModel.js`).

## Verified Multi-Condition Accuracy

| Test Case / Dataset | Expected | Detected | DER | Attribution Acc | Latency |
| --- | --- | --- | --- | --- | --- |
| `AMI EN2002a` (`12.15s`) | 4 | 3 | `0.3876` | `0.7512` | `1.75s–4.28s` |
| `LibriSpeech` clean (3 single-speaker clips) | 1 | `1, 1, 1` | `0.021–0.134` | `0.866–0.979` | `0.08–0.15s` |
| User single-speaker uploads (`Demo 2` 73s, `Demo 3` 28s) | 1 | `1, 1` | `0.0027`, `0.025` | `0.9973`, `0.975` | `0.73–1.83s` |
| Stitched 2-speaker real voices (`21.8s`, auto) | 2 | 2 | `0.1343` | `0.9502` | `0.503s` |
| Stitched 3-speaker real voices (`21.8s`, `exact=3`) | 3 | 3 | `0.5821` | `0.5025` | `0.583s` |
| Production `57-min Project Management` (`3452s`) | Multi | **4** (`581` segs) | — | — | `73.72s` |

## Manual Correction & Editing

- **Merge Speakers (`POST /api/meetings/:id/speakers/merge`):** Atomically reassigns segments from selected source speakers to a target speaker, removes redundant `speakers` entries, resyncs transcript text (`syncFullTranscriptFromSegments`), and updates ChromaDB metadata without retranscribing.
- **Inline Reassignment & Re-detection:** Users can reassign individual segments (`PUT /api/meetings/:id/segments/:segmentId`), rename speakers (`PUT /api/meetings/:id/speakers/:speakerId`), or click **Re-detect speakers** (`POST /api/meetings/:id/diarize`) using `Auto`, `Single Speaker`, `Exact Count`, or `Speaker Range`.
