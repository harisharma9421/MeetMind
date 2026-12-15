"""Reproducible subset downloader for MeetMind benchmark datasets.

Uses Hugging Face `datasets` streaming to fetch bounded subsets without downloading
multi-gigabyte archives unless explicitly requested. Never bypasses gated access.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "configs" / "datasets.json"
RAW_DIR = ROOT / "raw"
MANIFEST_DIR = ROOT / "manifests"


def load_config() -> dict:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def _write_wav(path: Path, array: np.ndarray, sample_rate: int) -> float:
    path.parent.mkdir(parents=True, exist_ok=True)
    arr = np.asarray(array, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=1)
    pcm = np.clip(arr, -1.0, 1.0)
    int16_pcm = (pcm * 32767.0).astype(np.int16)
    wavfile.write(str(path), int(sample_rate), int16_pcm)
    return float(len(pcm)) / float(sample_rate) if sample_rate else 0.0


def download_dataset(
    key: str,
    max_samples: int | None = None,
    split_override: str | None = None,
    revision: str | None = None,
) -> dict:
    from datasets import Audio, load_dataset

    cfg_all = load_config()
    if key not in cfg_all["datasets"]:
        raise KeyError(f"Unknown dataset key '{key}'. Available: {', '.join(cfg_all['datasets'])}")

    entry = cfg_all["datasets"][key]
    limit = int(max_samples or entry.get("maxSamples") or cfg_all["defaultMaxSamples"])
    split = split_override or entry["split"]

    hf_token = os.getenv("HF_TOKEN", "").strip() or None
    ds = load_dataset(
        entry["repoId"],
        entry.get("config"),
        split=split,
        streaming=bool(entry.get("streaming", True)),
        revision=revision,
        token=hf_token,
    )
    if entry.get("audioField") and entry["audioField"] in (getattr(ds, "features", {}) or {}):
        # Use decode=False so datasets never requires torchcodec/FFmpeg CLI; decode with PyAV/SciPy instead
        ds = ds.cast_column(entry["audioField"], Audio(decode=False))

    out_dir = RAW_DIR / key / split
    out_dir.mkdir(parents=True, exist_ok=True)
    records_path = out_dir / "records.jsonl"

    ai_service_root = ROOT.parent / "ai-service"
    if str(ai_service_root) not in sys.path:
        sys.path.insert(0, str(ai_service_root))
    from app.services.audio_decoder import decode_audio  # noqa: E402

    records: list[dict] = []
    for idx, row in enumerate(ds):
        if idx >= limit:
            break
        rec = {
            "sampleId": f"{key}_{split}_{idx:05d}",
            "groupId": str(row.get(entry.get("groupField", "id"), f"{key}_{idx}")),
            "dataset": key,
            "split": split,
            "language": entry.get("language", "en"),
        }

        if entry.get("audioField") and isinstance(row.get(entry["audioField"]), dict):
            audio_obj = row[entry["audioField"]]
            wav_file = out_dir / "audio" / f"{rec['sampleId']}.wav"
            wav_file.parent.mkdir(parents=True, exist_ok=True)
            if audio_obj.get("bytes"):
                ext = Path(audio_obj.get("path") or "audio.flac").suffix or ".flac"
                tmp_encoded = wav_file.with_suffix(ext)
                tmp_encoded.write_bytes(audio_obj["bytes"])
                try:
                    samples, sr = decode_audio(str(tmp_encoded), target_sample_rate=16000)
                finally:
                    tmp_encoded.unlink(missing_ok=True)
            elif audio_obj.get("path") and Path(audio_obj["path"]).exists():
                samples, sr = decode_audio(audio_obj["path"], target_sample_rate=16000)
            elif audio_obj.get("array") is not None:
                samples = np.asarray(audio_obj["array"], dtype=np.float32)
                sr = int(audio_obj.get("sampling_rate") or 16000)
            else:
                samples = np.zeros(0, dtype=np.float32)
                sr = 16000
            if samples.size > 0:
                dur = _write_wav(wav_file, samples, sr)
                rec["audioPath"] = str(wav_file.relative_to(ROOT)).replace("\\", "/")
                rec["durationSeconds"] = round(dur, 3)
                rec["sampleRate"] = int(sr)

        if entry.get("textField"):
            rec["text"] = str(row.get(entry["textField"]) or "").strip()
        if entry.get("summaryField"):
            rec["summary"] = str(row.get(entry["summaryField"]) or "").strip()
        if "speaker_id" in row:
            rec["speakerId"] = str(row["speaker_id"])
        if "begin_time" in row and "end_time" in row:
            rec["beginTime"] = float(row["begin_time"])
            rec["endTime"] = float(row["end_time"])
        if "topic" in row:
            rec["topic"] = str(row["topic"])

        records.append(rec)

    with records_path.open("w", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")

    digest = hashlib.sha256(records_path.read_bytes()).hexdigest()
    MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {
        "datasetKey": key,
        "repoId": entry["repoId"],
        "config": entry.get("config"),
        "split": split,
        "revision": revision or "default",
        "license": entry["license"],
        "sourceUrl": entry["sourceUrl"],
        "sampleCount": len(records),
        "recordsPath": str(records_path.relative_to(ROOT)).replace("\\", "/"),
        "sha256": digest,
        "downloadedAt": datetime.now(timezone.utc).isoformat(),
    }
    manifest_path = MANIFEST_DIR / f"{key}_{split}.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Download bounded MeetMind dataset subsets.")
    parser.add_argument("--dataset", required=True, help="Dataset key from datasets/configs/datasets.json")
    parser.add_argument("--max-samples", type=int, default=None, help="Maximum samples to stream/save")
    parser.add_argument("--split", default=None, help="Override split name")
    parser.add_argument("--revision", default=None, help="Optional pinned Hugging Face revision")
    args = parser.parse_args()

    manifest = download_dataset(
        args.dataset,
        max_samples=args.max_samples,
        split_override=args.split,
        revision=args.revision,
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
