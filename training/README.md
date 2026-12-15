# MeetMind 2.0 — Training & Experiment Tracking

This directory stores reproducible local training configurations, CPU-friendly fine-tuning scripts, experiment JSON records (displayed on the AI Evaluation & Training History dashboard), and gitignored model checkpoints.

- `configs/`: Hyperparameter & dataset split configs (`embedding_finetune.json`, `action_classifier.json`, `whisper_lora_colab.json`)
- `scripts/`: Executable PyTorch / SentenceTransformers / Transformers training pipelines
- `experiments/`: Recorded experiment metadata, train/validation loss curves, and baseline-vs-tuned comparisons
- `checkpoints/`: Saved local model weights (gitignored)
- `results/`: Held-out evaluation JSON artifacts
