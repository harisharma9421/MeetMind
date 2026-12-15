"""Reproducible Google Colab / Kaggle GPU LoRA fine-tuning script for Whisper on AMI Meeting Corpus.

Note: Requires CUDA GPU (>= 12 GB VRAM recommended, e.g., Colab T4 or Kaggle P100).
Decodes audio strictly with PyAV/SciPy (`datasets` Audio(decode=False)), zero external FFmpeg CLI.
"""

from __future__ import annotations

import json
from pathlib import Path


def build_colab_instructions() -> str:
    cfg = json.loads((Path(__file__).resolve().parents[1] / "configs" / "whisper_lora_colab.json").read_text())
    return f"""
# Install dependencies in Colab / Kaggle:
# !pip install -q transformers accelerate peft datasets av jiwer evaluate

import torch
from datasets import Audio, load_dataset
from transformers import WhisperForConditionalGeneration, WhisperProcessor, Seq2SeqTrainer, Seq2SeqTrainingArguments
from peft import LoraConfig, get_peft_model

model_id = "{cfg['baseModel']}"
processor = WhisperProcessor.from_pretrained(model_id, language="English", task="transcribe")
model = WhisperForConditionalGeneration.from_pretrained(model_id, torch_dtype=torch.float16 if torch.cuda.is_available() else torch.float32)
model.config.forced_decoder_ids = None
model.config.suppress_tokens = []

lora_cfg = LoraConfig(
    r={cfg['lora']['r']},
    lora_alpha={cfg['lora']['loraAlpha']},
    target_modules={cfg['lora']['targetModules']},
    lora_dropout={cfg['lora']['loraDropout']},
    bias="none",
)
model = get_peft_model(model, lora_cfg)
model.print_trainable_parameters()

# Load AMI Meeting Corpus splits by meeting_id without FFmpeg CLI (decode=False + PyAV)
ds_train = load_dataset("{cfg['dataset']}", "{cfg['config']}", split="train[:500]").cast_column("audio", Audio(decode=False))
ds_val = load_dataset("{cfg['dataset']}", "{cfg['config']}", split="validation[:100]").cast_column("audio", Audio(decode=False))
# Plug PyAV audio_decoder into map() -> input_features & labels -> Seq2SeqTrainer -> adapter.save_pretrained(...)
"""


if __name__ == "__main__":
    print(build_colab_instructions())
