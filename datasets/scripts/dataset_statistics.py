"""Compute actual dataset statistics and export JSON and CSV summaries."""

from __future__ import annotations

import argparse
import csv
import json
from collections import Counter
from pathlib import Path


def compute_statistics(records_path: Path, out_json: Path | None = None, out_csv: Path | None = None) -> dict:
    rows = [json.loads(line) for line in records_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    languages = Counter()
    splits = Counter()
    speakers: set[str] = set()
    groups: set[str] = set()
    total_duration = 0.0
    text_lengths: list[int] = []
    summary_lengths: list[int] = []
    missing_summary = 0

    for row in rows:
        languages[str(row.get("language") or "unknown")] += 1
        splits[str(row.get("split") or "unspecified")] += 1
        if row.get("speakerId"):
            speakers.add(str(row["speakerId"]))
        if row.get("groupId"):
            groups.add(str(row["groupId"]))
        if row.get("durationSeconds") is not None:
            total_duration += float(row["durationSeconds"])
        text_lengths.append(len(str(row.get("text") or "").split()))
        if row.get("summary") is not None:
            s = str(row.get("summary") or "").strip()
            if s:
                summary_lengths.append(len(s.split()))
            else:
                missing_summary += 1

    stats = {
        "totalSamples": len(rows),
        "uniqueGroups": len(groups),
        "uniqueSpeakers": len(speakers),
        "totalAudioDurationSeconds": round(total_duration, 2),
        "avgTranscriptWords": round(sum(text_lengths) / len(text_lengths), 2) if text_lengths else 0.0,
        "avgSummaryWords": round(sum(summary_lengths) / len(summary_lengths), 2) if summary_lengths else 0.0,
        "missingSummaries": missing_summary,
        "languageDistribution": dict(languages),
        "splitDistribution": dict(splits),
    }

    if out_json:
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(stats, indent=2), encoding="utf-8")

    if out_csv:
        out_csv.parent.mkdir(parents=True, exist_ok=True)
        with out_csv.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh)
            writer.writerow(["metric", "value"])
            for k, v in stats.items():
                writer.writerow([k, json.dumps(v) if isinstance(v, dict) else v])

    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate dataset statistics JSON/CSV.")
    parser.add_argument("--records", required=True)
    parser.add_argument("--out-json", default=None)
    parser.add_argument("--out-csv", default=None)
    args = parser.parse_args()
    stats = compute_statistics(
        Path(args.records),
        Path(args.out_json) if args.out_json else None,
        Path(args.out_csv) if args.out_csv else None,
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
