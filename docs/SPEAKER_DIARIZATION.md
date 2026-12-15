# MeetMind 2.0 — Speaker Diarization Architecture

## Implementation (`ai-service/app/services/diarization_service.py`)

Diarization runs strictly on already-decoded `16 kHz` mono waveforms (`np.ndarray`) without invoking FFmpeg subprocesses:

1. **Primary Tier — Pyannote.audio (`pyannote/speaker-diarization-3.1`)**: Used automatically when `pyannote.audio` is installed and `HF_TOKEN` is configured for gated Hugging Face model access. Passes `{"waveform": torch.from_numpy(samples).unsqueeze(0), "sample_rate": 16000}`.
2. **CPU Fallback Tier — Acoustic MFCC + Agglomerative Clustering**: Uses NumPy, SciPy (`dct`, `fft`), and `scikit-learn` (`AgglomerativeClustering` with cosine distance + silhouette score speaker-count selection between 1..6 speakers) when `HF_TOKEN` or `pyannote.audio` is unavailable.
3. **Graceful Degradation**: If diarization fails or is disabled (`DIARIZATION_ENABLED=false`), transcription succeeds normally and segments are saved without fabricated speaker names.

## Alignment & Editing

- `align_speakers_with_segments(segments, turns)` assigns each Whisper transcript segment to the speaker turn with maximum temporal overlap, generating generic labels (`Speaker 1`, `Speaker 2`, ...).
- Users manually assign real names via the Speaker Management panel (`PUT /api/meetings/:id/speakers/:speakerId`), which updates `speakers.display_name`, refreshes the plain-text transcript, and re-indexes ChromaDB.
