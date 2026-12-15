# MeetMind 2.0 — AI Evaluation Framework & Measured Benchmarks

## Framework Architecture (`evaluation/`)

- `metrics/asr_metrics.py`: Word Error Rate (`WER`) and Character Error Rate (`CER`) via `jiwer`.
- `metrics/diarization_metrics.py`: Permutation-invariant Diarization Error Rate (`DER`) with Hungarian speaker alignment (`scipy.optimize.linear_sum_assignment`).
- `metrics/text_metrics.py`: `ROUGE-1`, `ROUGE-2`, and `ROUGE-L` via `rouge-score`.
- `metrics/extraction_metrics.py`: Action-item token-overlap `Precision`, `Recall`, and `F1`.
- `metrics/rag_metrics.py`: Retrieval `Recall@K`, `Precision@K`, `MRR`, and citation coverage.
- `benchmarks/`: Modular runners for `transcription`, `diarization`, `summarization`, `action_extraction`, and `rag`.
- `scripts/run_benchmarks.py`: CLI + internal FastAPI runner saving runs into PostgreSQL (`evaluation_runs`, `evaluation_metrics`) and `evaluation/results/*.{json,csv}`.

## Measured Benchmark Results (Executed Runs Persisted in PostgreSQL)

> All numbers below were produced by running `evaluation/scripts/run_benchmarks.py --save-db` on local downloaded subsets without fabrication.

| Run ID (Prefix) | Suite | Dataset | Model / Baseline | Samples | Measured Metrics |
| --- | --- | --- | --- | --- | --- |
| `d8d2e9fe` | `summarization_baseline` | `dialogsum_norm` | `extractive-lead2-baseline` | 10 | ROUGE-1: `0.2855`, ROUGE-2: `0.0881`, ROUGE-L: `0.2323`, Avg latency: `0.0 ms` |
| `5668b231` | `action_extraction_baseline` | `action_items_gold` | `deterministic-rule-baseline` | 5 | Precision: `1.0`, Recall: `1.0`, F1: `1.0`, Assignee acc: `1.0`, Deadline acc: `0.6667` |
| `9e07bf20` | `rag_dense_retrieval` | `dialogsum_norm` | `sentence-transformers/all-MiniLM-L6-v2` | 10 | Recall@3: `1.0`, Precision@3: `0.3333`, MRR: `0.65`, Avg query latency: `456.35 ms` |
| `a2702b8b` | `asr_transcription_benchmark` | `librispeech_clean` | `openai/whisper-tiny` (CPU) | 3 | WER: `0.0667`, CER: `0.0251`, Decode: `42.17 ms`, Inference: `3829.67 ms`, RTF: `0.6187`, Peak Mem: `328.86 MB` |
| `ccfacd4a` | `asr_transcription_benchmark` | `librispeech_clean` | `openai/whisper-base` (CPU) | 3 | WER: `0.0333`, CER: `0.0031`, Decode: `12.51 ms`, Inference: `5645.76 ms`, RTF: `0.9121`, Peak Mem: `461.98 MB` |

## Restrictions & Evaluation Policy

- **No Self-Grading**: Pretrained baselines and external datasets (`LibriSpeech`, `DialogSum`) are evaluated against independent ground-truth labels rather than model-generated labels.
- **Role-Restricted Execution**: Running live benchmarks from the UI (`POST /api/evaluations/runs`) requires Workspace **Owner** or **Admin** role.
- **No Fabricated Numbers**: When no runs exist in a workspace, `EvaluationsPage` displays a clean empty state.
