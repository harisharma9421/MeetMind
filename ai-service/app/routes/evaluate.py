from __future__ import annotations

import sys
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.security import verify_internal

router = APIRouter()

REPO_ROOT = Path(__file__).resolve().parents[3]
EVAL_SCRIPTS = REPO_ROOT / "evaluation" / "scripts"
DATASETS_ROOT = REPO_ROOT / "datasets"
EVAL_CONFIGS = REPO_ROOT / "evaluation" / "configs"


class EvaluateRequest(BaseModel):
    suite: str = Field(..., pattern="^(transcription|diarization|summarization|action_extraction|rag)$")
    datasetKey: str = Field(..., min_length=1, max_length=64)
    maxSamples: int = Field(default=10, ge=1, le=50)
    useGroq: bool = False
    modelName: Optional[str] = None
    language: Optional[str] = None
    workspaceId: Optional[str] = None
    userId: Optional[str] = None
    runId: Optional[str] = None
    saveDb: bool = True


def _resolve_records_path(dataset_key: str) -> Path:
    if dataset_key == "action_items_gold":
        p = EVAL_CONFIGS / "action_items_gold.jsonl"
        if p.exists():
            return p

    processed = DATASETS_ROOT / "processed" / f"{dataset_key}_norm.jsonl"
    if processed.exists():
        return processed

    raw_dir = DATASETS_ROOT / "raw" / dataset_key
    if raw_dir.exists():
        for split in ("test", "validation", "train"):
            cand = raw_dir / split / "records.jsonl"
            if cand.exists():
                return cand

    # Safe local sample fixture fallback if user added samples/
    sample = DATASETS_ROOT / "samples" / f"{dataset_key}.jsonl"
    if sample.exists():
        return sample

    raise HTTPException(
        status_code=404,
        detail=(
            f"No downloaded or processed subset found for '{dataset_key}'. "
            f"Run datasets/scripts/download_datasets.py --dataset {dataset_key} first."
        ),
    )


@router.post("/evaluate")
def run_evaluation(body: EvaluateRequest, _: None = Depends(verify_internal)):
    if str(EVAL_SCRIPTS) not in sys.path:
        sys.path.insert(0, str(EVAL_SCRIPTS))
    from run_benchmarks import export_run_files, persist_run_to_postgres, run_suite

    records_path = _resolve_records_path(body.datasetKey)
    try:
        result = run_suite(
            suite=body.suite,
            records_path=records_path,
            max_samples=body.maxSamples,
            use_groq=body.useGroq,
            model_name=body.modelName,
            language=body.language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Evaluation failed: {exc}") from exc

    saved_id = (
        persist_run_to_postgres(
            result,
            workspace_id=body.workspaceId,
            user_id=body.userId,
            run_id=body.runId,
        )
        if body.saveDb
        else None
    )
    files = export_run_files(result, run_id=saved_id) if body.saveDb else {}
    return {**result, "runId": saved_id, "files": files}
