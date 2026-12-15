# MeetMind 2.0 — Verified Dataset Catalog

> [!NOTE]
> Dataset metadata, source URLs, and licenses below were verified directly via Hugging Face Hub (`huggingface` MCP `hub_repo_details`) and executed subset runs in `datasets/manifests/` and `datasets/metadata/`. Downloaded sample counts reflect only the subsets actually fetched into `datasets/raw/`.

## 1. Verified Dataset Registry (`datasets/configs/datasets.json`)

| Key | Official Source / Repo | Task | Languages | License | Local Subset Status |
| --- | --- | --- | --- | --- | --- |
| `fleurs_en` | [google/fleurs](https://huggingface.co/datasets/google/fleurs) (`en_us`) | Multilingual ASR | `en` | `CC-BY-4.0` | Catalogued (`test`, 20 default max) |
| `fleurs_hi` | [google/fleurs](https://huggingface.co/datasets/google/fleurs) (`hi_in`) | Multilingual ASR | `hi` | `CC-BY-4.0` | Catalogued (`test`, 20 default max) |
| `fleurs_mr` | [google/fleurs](https://huggingface.co/datasets/google/fleurs) (`mr_in`) | Multilingual ASR | `mr` | `CC-BY-4.0` | Catalogued (`test`, 20 default max) |
| `librispeech_clean` | [openslr/librispeech_asr](https://huggingface.co/datasets/openslr/librispeech_asr) (`clean`) | Clean Speech ASR | `en` | `CC-BY-4.0` | **Downloaded & validated** (`validation`, 3 samples, `18.57s` audio) |
| `ami_ihm` | [edinburghcstr/ami](https://huggingface.co/datasets/edinburghcstr/ami) (`ihm`) | Meeting ASR & Diarization | `en` | `CC-BY-4.0` | Catalogued (`test`, `meeting_id` grouping) |
| `dialogsum` | [knkarthick/dialogsum](https://huggingface.co/datasets/knkarthick/dialogsum) | Dialogue Summarization | `en` | `CC-BY-NC-SA-4.0` (Non-Commercial) | **Downloaded & normalized** (`test`, 10 samples) |
| `samsum` | [knkarthick/samsum](https://huggingface.co/datasets/knkarthick/samsum) | Dialogue Summarization | `en` | `CC-BY-NC-ND-4.0` (Non-Commercial) | Catalogued (`test`) |
| `qmsum` | [pszemraj/qmsum-cleaned](https://huggingface.co/datasets/pszemraj/qmsum-cleaned) (`no-prefix`) | Meeting QA / Long Context | `en` | `Apache-2.0` | **Downloaded** (`test`, 8 samples; note: `test` split hides target summaries) |
| `meetingbank` | [lytang/MeetingBank-transcript](https://huggingface.co/datasets/lytang/MeetingBank-transcript) | City Council Meeting Summarization | `en` | `CC-BY-NC-SA-4.0` (Non-Commercial) | Catalogued (`test`) |
| `action_items_gold` | `evaluation/configs/action_items_gold.jsonl` | Action Item Extraction | `en` | Internal Repository Gold Set | **Verified** (5 annotated transcripts) |

## 2. Other Candidate Datasets Evaluated During Research

- **Mozilla Common Voice (`mozilla-foundation/common_voice_17_0`)**: Official hosting moved to Mozilla Data Collective (CC0 1.0) in October 2025; excluded from unauthenticated HF streaming to avoid gated/redirect failures.
- **ICSI Meeting Corpus / AliMeeting**: Documented for external licensing/storage requirements; omitted from default auto-download due to multi-gigabyte archive size.

## 3. Commercial & Privacy Restrictions

- `dialogsum`, `samsum`, and `meetingbank` carry `-NC` (Non-Commercial) licenses and are restricted strictly to internal academic/engineering evaluation.
- Private user meeting recordings stored by MeetMind are **never** copied into `datasets/` or used for benchmarking/training.
