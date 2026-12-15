"""Normalize transcripts, speaker labels, summaries, and QA records with deduplication."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path


def normalize_text(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", str(text or "")).strip()
    return cleaned


def normalize_speaker(speaker: str | None) -> str | None:
    raw = str(speaker or "").strip()
    if not raw:
        return None
    return re.sub(r"\s+", " ", raw)


def preprocess_transcript_records(records_path: Path, out_path: Path) -> dict:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    seen_hashes: set[str] = set()
    kept = 0
    duplicates = 0
    invalid = 0

    with out_path.open("w", encoding="utf-8") as out_fh:
        for line in records_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            text = normalize_text(rec.get("text") or "")
            if not text:
                invalid += 1
                continue

            if rec.get("beginTime") is not None and rec.get("endTime") is not None:
                if float(rec["endTime"]) < float(rec["beginTime"]):
                    invalid += 1
                    continue

            digest = hashlib.sha256(f"{rec.get('groupId', '')}:{text.lower()}".encode("utf-8")).hexdigest()
            if digest in seen_hashes:
                duplicates += 1
                continue
            seen_hashes.add(digest)

            normalized = {
                **rec,
                "text": text,
                "speakerId": normalize_speaker(rec.get("speakerId")),
                "summary": normalize_text(rec.get("summary") or "") if rec.get("summary") is not None else None,
            }
            out_fh.write(json.dumps(normalized, ensure_ascii=False) + "\n")
            kept += 1

    return {"kept": kept, "duplicatesRemoved": duplicates, "invalidSkipped": invalid, "output": str(out_path)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Preprocess and deduplicate dataset transcripts.")
    parser.add_argument("--records", required=True, help="Input JSONL path")
    parser.add_argument("--out", required=True, help="Output normalized JSONL path")
    args = parser.parse_args()
    res = preprocess_transcript_records(Path(args.records), Path(args.out))
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
