"""Constructs a held-out multi-speaker AMI diarization evaluation recording from real AMI utterances."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[1]
AI_SERVICE_ROOT = ROOT.parent / "ai-service"
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from app.services.audio_decoder import decode_audio  # noqa: E402


def build_ami_diarization_eval(
    ami_records_path: Path = ROOT / "raw" / "ami_ihm" / "test" / "records.jsonl",
    out_dir: Path = ROOT / "processed" / "ami_diarization",
    gap_seconds: float = 0.25,
) -> Path:
    rows = [json.loads(l) for l in ami_records_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    sr = 16000
    gap = np.zeros(int(sr * gap_seconds), dtype=np.float32)

    pieces: list[np.ndarray] = []
    turns: list[dict] = []
    cursor = 0.0
    for row in rows:
        rel = row.get("audioPath")
        spk = row.get("speakerId")
        if not rel or not spk:
            continue
        wav_path = ROOT / rel
        if not wav_path.exists():
            continue
        samples, sample_rate = decode_audio(str(wav_path), target_sample_rate=sr)
        dur = len(samples) / float(sample_rate)
        if dur < 0.8:
            continue
        pieces.append(samples)
        turns.append({
            "speaker": str(spk),
            "start": round(cursor, 3),
            "end": round(cursor + dur, 3),
            "text": row.get("text", ""),
        })
        cursor += dur
        pieces.append(gap)
        cursor += gap_seconds
        if len(turns) >= 8:
            break

    if not turns:
        raise ValueError(f"No AMI utterances >= 0.8s found in {ami_records_path}")

    out_dir.mkdir(parents=True, exist_ok=True)
    audio_out = out_dir / "ami_en2002a_sequence.wav"
    joined = np.clip(np.concatenate(pieces), -1.0, 1.0)
    wavfile.write(str(audio_out), sr, (joined * 32767.0).astype(np.int16))

    record = {
        "sampleId": "ami_diarization_en2002a",
        "groupId": "EN2002a",
        "dataset": "ami_ihm_diarization",
        "language": "en",
        "audioPath": str(audio_out.relative_to(ROOT)).replace("\\", "/"),
        "durationSeconds": round(cursor, 3),
        "speakerTurns": turns,
    }
    jsonl_out = out_dir / "records.jsonl"
    jsonl_out.write_text(json.dumps(record) + "\n", encoding="utf-8")
    return jsonl_out


if __name__ == "__main__":
    path = build_ami_diarization_eval()
    print("Built AMI diarization benchmark:", path)
