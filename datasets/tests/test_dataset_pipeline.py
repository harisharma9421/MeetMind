"""Unit tests for dataset configs, normalization, leak-free splitting, and statistics."""

from __future__ import annotations

import json
import sys
from pathlib import Path

DATASETS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DATASETS_ROOT / "scripts"))

from dataset_statistics import compute_statistics  # noqa: E402
from download_datasets import load_config  # noqa: E402
from preprocess_transcripts import preprocess_transcript_records  # noqa: E402
from split_datasets import split_records_by_group  # noqa: E402
from validate_datasets import validate_manifest  # noqa: E402


def test_dataset_config_contains_verified_entries():
    cfg = load_config()
    assert cfg["defaultSeed"] == 42
    for key in ("fleurs_en", "fleurs_hi", "fleurs_mr", "ami_ihm", "dialogsum", "samsum", "qmsum"):
        assert key in cfg["datasets"]
        assert cfg["datasets"][key]["license"]
        assert cfg["datasets"][key]["sourceUrl"].startswith("https://")


def test_preprocess_split_and_statistics_prevent_group_leakage(tmp_path: Path):
    raw_records = tmp_path / "records.jsonl"
    rows = [
        {"sampleId": "s1", "groupId": "mtg_1", "text": "  Hello   team  ", "summary": "Greeting", "speakerId": "SPK1", "language": "en", "durationSeconds": 4.2},
        {"sampleId": "s2", "groupId": "mtg_1", "text": "Hello team", "summary": "Greeting", "speakerId": "SPK1", "language": "en", "durationSeconds": 4.2},
        {"sampleId": "s3", "groupId": "mtg_1", "text": "We decided on Postgres.", "summary": "DB decision", "speakerId": "SPK2", "language": "en", "durationSeconds": 5.0},
        {"sampleId": "s4", "groupId": "mtg_2", "text": "Finish auth tests.", "summary": "Testing", "speakerId": "SPK3", "language": "en", "durationSeconds": 3.5},
        {"sampleId": "s5", "groupId": "mtg_3", "text": "Deploy Friday.", "summary": "Release", "speakerId": "SPK1", "language": "en", "durationSeconds": 2.8},
        {"sampleId": "s6", "groupId": "mtg_4", "text": "", "summary": "", "speakerId": "SPK1", "language": "en"},
    ]
    raw_records.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")

    norm_path = tmp_path / "normalized.jsonl"
    prep_res = preprocess_transcript_records(raw_records, norm_path)
    assert prep_res["kept"] == 4
    assert prep_res["duplicatesRemoved"] == 1
    assert prep_res["invalidSkipped"] == 1

    split_dir = tmp_path / "splits"
    split_res = split_records_by_group(norm_path, split_dir, seed=42)
    assert split_res["totalGroups"] == 3

    def groups_in(split_name: str) -> set[str]:
        p = split_dir / f"{split_name}.jsonl"
        return {json.loads(l)["groupId"] for l in p.read_text(encoding="utf-8").splitlines() if l.strip()}

    g_train, g_val, g_test = groups_in("train"), groups_in("validation"), groups_in("test")
    assert g_train.isdisjoint(g_val)
    assert g_train.isdisjoint(g_test)
    assert g_val.isdisjoint(g_test)

    stats = compute_statistics(norm_path, tmp_path / "stats.json", tmp_path / "stats.csv")
    assert stats["totalSamples"] == 4
    assert stats["uniqueGroups"] == 3
    assert stats["uniqueSpeakers"] == 3
    assert (tmp_path / "stats.json").exists()
    assert (tmp_path / "stats.csv").exists()
