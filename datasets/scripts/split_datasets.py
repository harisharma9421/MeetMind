"""Leak-free dataset splitting grouped strictly by meeting/recording groupId."""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path


def split_records_by_group(
    records_path: Path,
    out_dir: Path,
    train_ratio: float = 0.7,
    val_ratio: float = 0.15,
    seed: int = 42,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    rows = [json.loads(line) for line in records_path.read_text(encoding="utf-8").splitlines() if line.strip()]

    groups: dict[str, list[dict]] = {}
    for row in rows:
        gid = str(row.get("groupId") or row.get("sampleId"))
        groups.setdefault(gid, []).append(row)

    group_ids = sorted(groups.keys())
    rng = random.Random(seed)
    rng.shuffle(group_ids)

    n = len(group_ids)
    n_train = max(1, int(n * train_ratio)) if n >= 3 else max(1, n - 1)
    n_val = max(0, int(n * val_ratio)) if n >= 3 else 0
    if n >= 3 and n_train + n_val >= n:
        n_val = max(1, n - n_train - 1)
        n_train = n - n_val - 1

    train_gids = set(group_ids[:n_train])
    val_gids = set(group_ids[n_train:n_train + n_val])
    test_gids = set(group_ids[n_train + n_val:])

    splits = {"train": [], "validation": [], "test": []}
    for gid in group_ids:
        target = "train" if gid in train_gids else "validation" if gid in val_gids else "test"
        splits[target].extend(groups[gid])

    summary = {"seed": seed, "totalGroups": n, "counts": {}}
    for split_name, split_rows in splits.items():
        p = out_dir / f"{split_name}.jsonl"
        with p.open("w", encoding="utf-8") as fh:
            for item in split_rows:
                fh.write(json.dumps({**item, "split": split_name}, ensure_ascii=False) + "\n")
        summary["counts"][split_name] = len(split_rows)

    (out_dir / "split_manifest.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Split dataset without meeting/recording leakage.")
    parser.add_argument("--records", required=True, help="Normalized JSONL path")
    parser.add_argument("--out-dir", required=True, help="Output split directory")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    print(json.dumps(split_records_by_group(Path(args.records), Path(args.out_dir), seed=args.seed), indent=2))


if __name__ == "__main__":
    main()
