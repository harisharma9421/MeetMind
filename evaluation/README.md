# MeetMind AI Evaluation Framework

Reproducible benchmarking suite covering ASR (`WER`, `CER`), Diarization (`DER`), Summarization (`ROUGE-1/2/L`), Extraction (`Precision`, `Recall`, `F1`), and RAG (`Recall@K`, `Precision@K`, `MRR`, citation coverage).

Run tests:
```powershell
.\ai-service\.venv\Scripts\python.exe -m pytest -v evaluation\tests
```

Run a measured summarization baseline on downloaded DialogSum subset and save to PostgreSQL:
```powershell
.\ai-service\.venv\Scripts\python.exe evaluation\scripts\run_benchmarks.py --suite summarization --records datasets\raw\dialogsum\test\records.jsonl --max-samples 10 --save-db
```
