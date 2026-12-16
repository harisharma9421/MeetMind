# MeetMind 2.0 — Speaker Diarization Architecture

## Separated Post-Transcription Workflow

Speaker diarization is intentionally decoupled from speech transcription:

1. Express completes Whisper streaming first, saves `transcripts` + `transcript_segments`, marks the meeting `transcribed`, and notifies SSE subscribers (`stage: "transcript_ready"`) so users can read, search, edit, and export transcripts right away.
2. When diarization is enabled (default in `balanced` and `high_accuracy` modes), `processingWorker.js` enqueues a separate PostgreSQL-backed `diarization` job.
3. Users can trigger or retry speaker identification independently at any time via `POST /api/meetings/:id/diarize` (or the **Identify speakers** / **Re-identify speakers** button in `MeetingDetailPage.jsx`) without re-running Whisper.
4. If diarization fails or is unavailable, the meeting's completed transcript and segments remain intact.

## Implementation (`ai-service/app/services/diarization_service.py`)

Diarization operates on decoded `16 kHz` mono waveforms (`np.ndarray`) without FFmpeg subprocesses:

1. **Primary Tier — Pyannote.audio (`pyannote/speaker-diarization-3.1`)**: Used automatically when `pyannote.audio` is installed and `HF_TOKEN` is configured.
2. **CPU Fallback Tier — Acoustic MFCC + Agglomerative Clustering**: Uses NumPy, SciPy (`dct`, `fft`), and `scikit-learn` (`AgglomerativeClustering` with cosine affinity + silhouette speaker-count estimation `1..6`) when Pyannote or `HF_TOKEN` is unavailable.
3. **Graceful Degradation**: Disabled via `DIARIZATION_ENABLED=false` cleanly without generating fabricated speaker identities.

## Alignment & Editing

- `meetingModel.applySpeakerTurns(meetingId, turns)` assigns each persisted `transcript_segments` row to the overlapping speaker turn while preserving any manual segment text edits, upserts generic `Speaker 1`, `Speaker 2` rows in `speakers`, resynchronizes full transcript text, and queues ChromaDB re-indexing.
- Users assign real participant names via `PUT /api/meetings/:id/speakers/:speakerId`.
