"""Validate downloaded or processed dataset records and manifests."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def validate_manifest(manifest_path: Path) -> dict:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    records_path = ROOT / manifest["recordsPath"]
    if not records_path.exists():
        raise FileNotFoundError(f"Missing records file: {records_path}")

    actual_sha = hashlib.sha256(records_path.read_bytes()).hexdigest()
    checksum_ok = actual_sha == manifest.get("sha256")

    lines = [line for line in records_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    valid_count = 0
    invalid_count = 0
    missing_audio = 0

    for line in lines:
        rec = json.loads(line)
        has_text = bool(str(rec.get("text") or "").strip())
        audio_rel = rec.get("audioPath")
        audio_ok = True
        if audio_rel:
            audio_ok = (ROOT / audio_rel).exists() and (ROOT / audio_rel).stat().st_size > 0
            if not audio_ok:
                missing_audio += 1
        if has_text and audio_ok:
            valid_count += 1
        else:
            invalid_count += 1

    return {
        "manifest": str(manifest_path.name),
        "datasetKey": manifest.get("datasetKey"),
        "expectedSamples": manifest.get("sampleCount"),
        "actualRows": len(lines),
        "validRows": valid_count,
        "invalidRows": invalid_count,
        "missingAudio": missing_audio,
        "checksumOk": checksum_ok,
        "valid": bool(checksum_ok and len(lines) == manifest.get("sampleCount") and invalid_count == 0),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate dataset manifests and records.")
    parser.add_argument("--manifest", default=None, help="Specific manifest JSON filename or path")
    args = parser.parse_args()

    manifest_dir = ROOT / "manifests"
    targets = [Path(args.manifest)] if args.manifest else sorted(manifest_dir.glob("*.json"))
    results = [validate_manifest(p) for p in targets]
    print(json.dumps(results, indent=2))
    if any(not r["valid"] for r in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
