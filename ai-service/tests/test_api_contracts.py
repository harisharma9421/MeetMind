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


def test_transcribe_stream_emits_ndjson_progress_and_result(tmp_path: Path):
    import json
    from unittest.mock import patch
    import numpy as np
    from scipy.io import wavfile

    wav_path = tmp_path / "sample.wav"
    t = np.linspace(0, 1.5, 24000, endpoint=False, dtype=np.float32)
    wavfile.write(str(wav_path), 16000, (0.2 * np.sin(2 * np.pi * 240 * t) * 32767).astype(np.int16))

    def fake_transcribe(source_path: str, **kwargs):
        cb = kwargs.get("progress_cb")
        if cb:
            cb({
                "stage": "transcribing_audio",
                "progress": 50,
                "processedSeconds": 0.75,
                "totalSeconds": 1.5,
                "elapsedSeconds": 0.2,
                "etaSeconds": 0.2,
                "model": "base",
                "device": "cpu",
                "computeType": "int8",
            })
        return {
            "cancelled": False,
            "transcript": "Streaming route test passed.",
            "segments": [{"segmentIndex": 0, "startTime": 0.0, "endTime": 1.5, "text": "Streaming route test passed.", "language": "en"}],
            "language": "en",
            "model": "base",
            "engine": "faster_whisper",
            "device": "cpu",
            "computeType": "int8",
            "durationSeconds": 1.5,
        }

    orig_key = settings.internal_api_key
    settings.internal_api_key = "test-secret-key"
    try:
        with patch("app.routes.transcribe.transcribe_audio_detailed", side_effect=fake_transcribe):
            with wav_path.open("rb") as fh:
                resp = client.post(
                    "/ai/transcribe/stream",
                    headers={"x-internal-key": "test-secret-key"},
                    files={"file": ("sample.wav", fh, "audio/wav")},
                    data={"quality_mode": "balanced"},
                )
        assert resp.status_code == 200
        lines = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
        assert any(evt.get("type") == "progress" and evt.get("progress") == 50 for evt in lines)
        result_evts = [evt for evt in lines if evt.get("type") == "result"]
        assert len(result_evts) == 1
        assert result_evts[0]["data"]["transcript"] == "Streaming route test passed."
    finally:
        settings.internal_api_key = orig_key

