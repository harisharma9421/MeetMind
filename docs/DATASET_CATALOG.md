# MeetMind 2.0 — Dataset Catalog (Phase 0 Baseline)

> [!IMPORTANT]
> **Metadata Verification Policy:** Per project rules, dataset metadata must not be fabricated. In Phase 0, **Kaggle MCP is not connected** in the local MCP server configuration (`colab-mcp`, `context7`, `gsd`, `huggingface`, `playwright`, `stitch` are connected). Therefore, exact verified URLs, versions, sizes, sample counts, licenses, and field schemas for each dataset will be inspected and populated directly from official sources / Hugging Face / Kaggle during **Phase 2** before any large downloads occur.

---

## 1. Current Repository Data Assets

| Asset | Path | Purpose | Notes |
| --- | --- | --- | --- |
| Sample Transcript | `database/sample_meeting.txt` | 27-line synthetic sprint planning transcript (Priya, Amit, Rahul) | Used by `backend/scripts/seed.js` for local development smoke testing. Not a benchmark dataset. |

---

## 2. Candidate Datasets for Phase 2 Evaluation & Pipeline Validation

| Candidate Dataset | Target MeetMind Capabilities | Primary Official Source to Verify in Phase 2 | Kaggle MCP / Source Status |
| --- | --- | --- | --- |
| **AMI Meeting Corpus** | Multi-speaker transcription (WER/CER), speaker diarization (DER), abstractive/extractive meeting summarization | University of Edinburgh / Hugging Face (`edinburghcstr/ami`) | To be verified in Phase 2 |
| **ICSI Meeting Corpus** | Multi-party meeting ASR, diarization, dialogue structure | ICSI Berkeley / LDC / Hugging Face mirrors | To be verified in Phase 2 |
| **QMSum** | Query-based meeting summarization & meeting QA / RAG retrieval | Yale-LILY (`Yale-LILY/QMSum`) | To be verified in Phase 2 |
| **MeetingBank** | City council long-meeting summarization & segmentation | MeetingBank official release / Hugging Face | To be verified in Phase 2 |
| **SAMSum** | Short dialogue summarization baseline | Samsung / Hugging Face (`samsum`) | To be verified in Phase 2 |
| **DialogSum** | Multi-turn dialogue summarization & topic extraction | Hugging Face (`knkarthick/dialogsum`) | To be verified in Phase 2 |
| **AliMeeting** | Multi-speaker Mandarin meeting ASR & diarization | OpenSLR / ModelScope / Hugging Face | To be verified in Phase 2 |
| **Mozilla Common Voice** | Multilingual speech recognition (WER/CER) | Mozilla Foundation / Hugging Face | To be verified in Phase 2 |
| **FLEURS** | Multilingual speech recognition & language identification | Google / Hugging Face (`google/fleurs`) | To be verified in Phase 2 |

---

## 3. Planned Phase 2 Pipeline Standards

Once Phase 2 begins (starting with small representative subsets after user approval):
1. **Required Verified Fields per Dataset:** Official source, verified URL, license & commercial restrictions, version, disk size, sample count, schema fields, languages, annotation format, intended usage, preprocessing steps, and split strategy.
2. **Leakage Prevention:** All splits (`train`/`val`/`test`) performed strictly at the **meeting or recording ID level**, never at the utterance or chunk level.
3. **Storage & Git Hygiene:** Large datasets, audio files, and model checkpoints must reside in gitignored directories (e.g., `ai-service/data/raw`, `ai-service/data/processed`).
4. **Privacy Boundary:** Private user recordings will never enter training or evaluation datasets without explicit user consent.
