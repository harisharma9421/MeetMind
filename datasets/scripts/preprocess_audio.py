"""Preprocess dataset audio using MeetMind's PyAV/SciPy media decoder (no system FFmpeg)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parent
sys.path.insert(0, str(REPO_ROOT / "ai-service"))

from app.services.audio_decoder import decode_audio_with_metadata  # noqa: E402


def preprocess_audio_records(
    records_path: Path,
    out_dir: Path,
    min_duration_s: float = 0.3,
    max_duration_s: float = 3600.0,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    audio_out = out_dir / "audio"
    audio_out.mkdir(parents=True, exist_ok=True)

    kept = 0
    skipped = 0
    out_records = out_dir / "audio_records.jsonl"

    with out_records.open("w", encoding="utf-8") as out_fh:
        for line in records_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            audio_rel = rec.get("audioPath")
            if not audio_rel:
                continue
            src_path = ROOT / audio_rel
            try:
                decoded = decode_audio_with_metadata(str(src_path), target_sample_rate=16000)
            except Exception:
                skipped += 1
                continue

            if decoded.duration_seconds < min_duration_s or decoded.duration_seconds > max_duration_s:
                skipped += 1
                continue

            dest = audio_out / f"{rec['sampleId']}.wav"
            int16_pcm = (np.clip(decoded.samples, -1.0, 1.0) * 32767.0).astype(np.int16)
            wavfile.write(str(dest), 16000, int16_pcm)

            rec["audioPath"] = str(dest.relative_to(ROOT)).replace("\\", "/")
            rec["durationSeconds"] = round(decoded.duration_seconds, 3)
            rec["sampleRate"] = 16000
            rec["channels"] = 1
            rec["decoder"] = decoded.decoder
            out_fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            kept += 1

    return {"kept": kept, "skipped": skipped, "output": str(out_records)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Preprocess dataset audio via PyAV/SciPy.")
    parser.add_argument("--records", required=True, help="Input records.jsonl path")
    parser.add_argument("--out-dir", required=True, help="Output processed directory")
    args = parser.parse_args()
    res = preprocess_audio_records(Path(args.records), Path(args.out_dir))
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
