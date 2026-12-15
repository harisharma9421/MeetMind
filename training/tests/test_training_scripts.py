"""Unit tests for training data preparation and model comparison logic."""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "training" / "scripts"))


def test_training_configs_and_datasets_have_zero_overlap():
    gold = {
        json.loads(l)["transcript"].strip()
        for l in (REPO_ROOT / "evaluation" / "configs" / "action_items_gold.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    }
    train = {
        json.loads(l)["text"].strip()
        for l in (REPO_ROOT / "training" / "configs" / "action_utterances_train.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    }
    assert len(gold) >= 5
    assert len(train) >= 20
    assert gold.isdisjoint(train), "Training utterances must never overlap held-out gold eval set"


def test_colab_whisper_lora_script_builds_valid_peft_snippet():
    from finetune_whisper_lora_colab import build_colab_instructions

    snippet = build_colab_instructions()
    assert "LoraConfig" in snippet
    assert "Audio(decode=False)" in snippet
