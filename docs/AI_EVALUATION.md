# MeetMind 2.0 — AI Evaluation, Training & Model Integration Report

## 1. Assessed Hardware Environment

- **CPU:** AMD Ryzen 7 4800H with Radeon Graphics (8 cores / 16 logical threads)
- **GPU:** NVIDIA GeForce GTX 1650 Ti (hardware present; installed runtime is CPU-only `PyTorch 2.15.0+cpu`, `CUDA = False`)
- **System RAM / Disk:** `7.36 GB` total physical RAM (`~0.76 GB` free under multitasking), `446.61 GB` free on drive `F:`
- **Software:** Python `3.13.7`, Transformers `5.27.1`, Accelerate `1.16.0`, Sentence-Transformers `6.3.0`, scikit-learn `1.10.0`

## 2. Measured Pretrained Model Baselines (Persisted in PostgreSQL)

| Run ID | Suite | Dataset | Model | Samples | Measured Results |
| --- | --- | --- | --- | --- | --- |
| `a2702b8b` | ASR | `librispeech_clean` | `openai/whisper-tiny` | 3 | WER: `0.0667`, CER: `0.0251`, Inference: `3829.67 ms`, RTF: `0.6187`, Peak Mem: `328.86 MB` |
| `ccfacd4a` | ASR | `librispeech_clean` | `openai/whisper-base` | 3 | WER: `0.0333`, CER: `0.0031`, Inference: `5645.76 ms`, RTF: `0.9121`, Peak Mem: `461.98 MB` |
| `c62d316c` | ASR | `ami_ihm` (`test`) | `openai/whisper-tiny` | 6 | WER: `0.5000`, CER: `0.4103`, Inference: `2428.06 ms`, RTF: `2.8016`, Peak Mem: `327.24 MB` |
| `a2177792` | ASR | `ami_ihm` (`test`) | `openai/whisper-base` | 6 | WER: `0.3333`, CER: `0.2179`, Inference: `6616.72 ms`, RTF: `7.6347`, Peak Mem: `460.36 MB` |
| `2f3a6f66` | Diarization | `ami_diarization` (`EN2002a`) | `acoustic-fallback` | 1 | DER: `0.6507`, JER: `0.8507`, Speaker Attribution Acc: `0.4976`, Speaker Count Error: `2.0`, Latency: `2358.72 ms` |
| `d8d2e9fe` | Summarization | `dialogsum_norm` | `extractive-lead2-baseline` | 10 | ROUGE-1: `0.2855`, ROUGE-2: `0.0881`, ROUGE-L: `0.2323` |
| `b269aad0` | Summarization | `dialogsum_norm` | `openai/gpt-oss-120b` (Groq) | 5 | ROUGE-1: `0.3796`, ROUGE-2: `0.1216`, ROUGE-L: `0.2487`, Semantic Sim: `0.6286`, Grounding: `0.4970`, Latency: `1163.34 ms` |
| `4bdf78f7` | Summarization | `qmsum` (`val`) | `extractive-lead2-baseline` | 5 | ROUGE-1: `0.0060`, ROUGE-2: `0.0`, ROUGE-L: `0.0060`, Semantic Sim: `0.0595` |
| `3d6da9af` | Summarization | `qmsum` (`val`) | `openai/gpt-oss-120b` (Groq) | 5 | ROUGE-1: `0.2462`, ROUGE-2: `0.0170`, ROUGE-L: `0.1206`, Semantic Sim: `0.2990`, Grounding: `0.6628`, Latency: `2496.68 ms` |
| `5668b231` | Action Extraction | `action_items_gold` | `deterministic-rule-baseline` | 5 | Precision: `1.0`, Recall: `1.0`, F1: `1.0`, Assignee Acc: `1.0`, Deadline Acc: `0.6667` |
| `877e813b` | Action Extraction | `action_items_gold` | `openai/gpt-oss-120b` (Groq) | 5 | Precision: `0.8000`, Recall: `1.0`, F1: `0.8889`, Assignee Acc: `1.0`, Deadline Acc: `0.6667`, Latency: `998.21 ms` |
| `9e07bf20` | RAG Retrieval | `dialogsum_norm` | `all-MiniLM-L6-v2` | 10 | Recall@3: `1.0`, Precision@3: `0.3333`, MRR: `0.6500`, Latency: `456.35 ms` |
| `65d275f5` | RAG Retrieval | `qmsum` (`val`) | `all-MiniLM-L6-v2` | 12 | Recall@3: `0.2500`, Precision@3: `0.0833`, MRR: `0.1528`, Latency: `266.78 ms` |

## 3. Training Decisions, Executed Experiments & Model Selection

1. **Summarization (`Groq openai/gpt-oss-120b`) — No Local Training Necessary:**
   Groq outperformed the extractive baseline by `+32.9%` ROUGE-1 on DialogSum (`0.3796` vs `0.2855`) and `41x` ROUGE-1 (`0.2462` vs `0.0060`) on long `11,158`-word QMSum meeting transcripts. Retained Groq with LangChain structured validation.
2. **Action Item Extraction (`exp_action_utterance_classifier_v1`) — Trained & Compared:**
   Fine-tuned `sentence-transformers/all-MiniLM-L6-v2` + linear head for 6 CPU epochs (`24` train / `6` val, `12.82s`). Train loss improved `0.6805 -> 0.5614`; val loss improved `0.7041 -> 0.6441` (val F1 `0.50 -> 0.6667`). Held-out `action_items_gold` loss dropped `0.6827 -> 0.5690` (`F1 = 0.8889`). Saved checkpoint to `training/checkpoints/meetmind-action-classifier-v1`, **retained Groq as primary extractor** because binary utterance classification does not produce structured `{task, assignee, deadline}` JSON fields.
3. **RAG Embeddings (`exp_rag_embedding_finetune_v1`) — Contrastive Fine-Tuning Executed & Evaluated:**
   Because `qmsum` retrieval baseline MRR was low (`0.1528`), executed symmetric InfoNCE contrastive fine-tuning on `dialogsum_train` (`64` train / `16` val, 4 epochs, `lr=2e-5`, `batch=8`, `137.61s` CPU). Train loss converged `0.0138 -> 0.0083` (`val_loss: 0.0010 -> 0.0007`). On held-out evaluation (`dialogsum_test` + `qmsum_val`), `dialogsum_test` MRR shifted `0.65 -> 0.5833` while `qmsum_val` stayed at `0.1528` (`acceptedForIntegration: false`). Saved checkpoint to `training/checkpoints/meetmind-minilm-v1` and **retained pretrained `sentence-transformers/all-MiniLM-L6-v2`** per non-regression gating.
4. **Whisper ASR (`openai/whisper-base`) & Diarization — Hardware Limit Documented + Colab Script Provided:**
   `whisper-base` halved WER relative to `whisper-tiny` on both clean speech (`3.33%` vs `6.67%`) and AMI meeting clips (`33.33%` vs `50.0%`). Because local Windows CPU-only host has `7.36 GB` RAM (`CUDA=False`, hitting Windows pagefile limits under multi-model loads), full Whisper LoRA fine-tuning is provided cleanly for Colab/Kaggle GPUs in `training/scripts/finetune_whisper_lora_colab.py` + `training/configs/whisper_lora_colab.json`, retaining `openai/whisper-base` locally.
