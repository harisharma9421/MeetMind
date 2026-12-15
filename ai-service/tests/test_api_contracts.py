"""FastAPI route & internal-auth contract tests (runs without FFmpeg CLI)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)


def test_health_reports_pyav_decoder_without_system_ffmpeg():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["mediaDecoder"]["ready"] is True
    assert data["mediaDecoder"]["pyav"] is True
    assert data["mediaDecoder"]["systemFfmpegRequired"] is False
    assert "mp4" in data["mediaDecoder"]["supportedFormats"]
    assert "webm" in data["mediaDecoder"]["supportedFormats"]


def test_evaluate_requires_internal_key_when_configured():
    orig_key = settings.internal_api_key
    settings.internal_api_key = "test-secret-key"
    try:
        unauth = client.post(
            "/ai/evaluate",
            json={"suite": "action_extraction", "datasetKey": "action_items_gold", "saveDb": False},
        )
        assert unauth.status_code == 401

        auth = client.post(
            "/ai/evaluate",
            headers={"x-internal-key": "test-secret-key"},
            json={
                "suite": "action_extraction",
                "datasetKey": "action_items_gold",
                "maxSamples": 5,
                "saveDb": False,
            },
        )
        assert auth.status_code == 200
        body = auth.json()
        assert body["suiteName"] == "action_extraction_baseline"
        assert body["sampleCount"] == 5
        metric_names = {m["name"] for m in body["metrics"]}
        assert {"precision", "recall", "f1"}.issubset(metric_names)
    finally:
        settings.internal_api_key = orig_key
