# MeetMind 2.0 — Reproducible Dataset Pipeline

## Directory Structure

```text
datasets/
├── README.md
├── configs/datasets.json       # Versioned source repos, fields, group IDs, licenses
├── manifests/                  # SHA-256 download manifests
├── raw/                        # Gitignored raw JSONL + decoded 16kHz WAV clips
├── processed/                  # Gitignored normalized JSONL & group-isolated splits
├── metadata/                   # Exported JSON & CSV dataset statistics
├── scripts/
│   ├── download_datasets.py    # Streaming HF subset downloader (uses Audio(decode=False) + PyAV/SciPy)
│   ├── validate_datasets.py    # Schema, duration, and empty-record validation
│   ├── preprocess_audio.py     # Re-encode/normalize audio to 16 kHz mono WAV via audio_decoder.py
│   ├── preprocess_transcripts.py
│   ├── split_datasets.py       # Group/meeting-level deterministic split (zero group leakage)
│   └── dataset_statistics.py   # Real duration, word count, and split stats export
└── tests/test_dataset_pipeline.py
```

## Leakage-Free Splitting Strategy

`split_datasets.py` groups all records by `groupId` (e.g., `meeting_id` for AMI/MeetingBank, `chapter_id` for LibriSpeech, conversation `id` for DialogSum/QMSum) using a deterministic seed (`42` default) before assigning `train`, `validation`, and `test` partitions. Utterances or turns from the same meeting never span multiple splits.

## Usage

```powershell
# Download bounded subset without torchcodec or FFmpeg CLI
.\ai-service\.venv\Scripts\python.exe datasets\scripts\download_datasets.py --dataset librispeech_clean --max-samples 3

# Validate records
.\ai-service\.venv\Scripts\python.exe datasets\scripts\validate_datasets.py --records datasets\raw\librispeech_clean\validation\records.jsonl

# Normalize transcripts & export stats
.\ai-service\.venv\Scripts\python.exe datasets\scripts\dataset_statistics.py --records datasets\raw\librispeech_clean\validation\records.jsonl --out-json datasets\metadata\librispeech_clean_stats.json --out-csv datasets\metadata\librispeech_clean_stats.csv
```
