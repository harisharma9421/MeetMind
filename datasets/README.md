# MeetMind Dataset Pipeline

Reproducible dataset management for ASR, diarization, meeting summarization, and RAG evaluation.

- `configs/datasets.json` — Pinned dataset repositories, configs, licenses, and bounded sample limits.
- `scripts/download_datasets.py` — Streaming subset downloader (Hugging Face `datasets`).
- `scripts/validate_datasets.py` — SHA-256 manifest and schema integrity checks.
- `scripts/preprocess_audio.py` — Audio decoding/resampling via `ai-service` PyAV/SciPy decoder (no FFmpeg CLI).
- `scripts/preprocess_transcripts.py` — Text normalization, speaker cleanup, and deduplication.
- `scripts/split_datasets.py` — Leak-free meeting/group-level train/val/test splitting.
- `scripts/dataset_statistics.py` — JSON/CSV dataset analytics.

Large raw and processed artifacts (`raw/`, `processed/`) are gitignored.
