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


def test_summarize_long_transcript_uses_structured_map_reduce_json():
    import json
    from datetime import date
    from unittest.mock import patch
    from langchain_core.messages import AIMessage
    from langchain_core.runnables import RunnableLambda
    from app.services import llm_service

    long_transcript = "Alice: We agreed to ship v2 on Friday. Bob: I will verify tests. " * 320
    assert len(long_transcript) > 14000

    build_calls: list[bool] = []

    def fake_build_llm(temperature=0.2, json_mode=False, model=None):
        build_calls.append(bool(json_mode))

        def _invoke(inp):
            text = str(inp)
            # Both Map and Reduce prompts explicitly request JSON.
            assert json_mode is True
            assert "json" in text.lower()
            if "Excerpt:" in text:
                return AIMessage(
                    content=json.dumps({
                        "chunk_id": "chunk_001",
                        "summary": "Alice and Bob aligned on v2 delivery on Friday.",
                        "topics": ["v2 delivery"],
                        "decisions": ["Ship v2 on Friday"],
                        "action_items": [{"task": "Verify tests", "assigned_to": "Bob", "deadline": "Friday", "priority": "Not specified"}],
                        "commitments": [],
                        "risks": [],
                        "blockers": [],
                        "open_questions": [],
                        "evidence": ["Alice: We agreed to ship v2 on Friday."],
                    })
                )
            return AIMessage(
                content=json.dumps({
                    "short_summary": "Alice and Bob aligned on v2 delivery.",
                    "detailed_summary": "Detailed notes from Map-Reduce excerpts.",
                    "discussion_points": ["v2 delivery timeline"],
                    "decisions": ["Ship v2 on Friday"],
                    "problems": [],
                    "future_plans": [],
                    "key_takeaways": ["Verify tests before launch"],
                    "topics": ["Release"],
                    "open_questions": [],
                    "commitments": [],
                    "follow_ups": [],
                    "action_items": [{"task": "Verify tests", "assigned_to": "Bob", "deadline": "Friday", "priority": "Not specified"}],
                })
            )

        return RunnableLambda(_invoke)

    fake_meeting = {
        "id": "00000000-0000-0000-0000-000000000001",
        "workspace_id": "00000000-0000-0000-0000-000000000009",
        "title": "Long Weekly Sync",
        "meeting_date": date(2026, 12, 16),
        "participants": "Alice, Bob",
        "transcript_text": long_transcript,
    }

    with patch.object(llm_service, "_load_meeting", return_value=fake_meeting):
        with patch.object(llm_service, "_load_segments", return_value=[]):
            with patch.object(llm_service, "_load_cached_checkpoints", return_value={}):
                with patch.object(llm_service, "_save_chunk_checkpoint"):
                    with patch.object(llm_service, "build_llm", side_effect=fake_build_llm):
                        out = llm_service.summarize_meeting(fake_meeting["id"], "00000000-0000-0000-0000-000000000002")

    assert build_calls == [True, True]
    assert out["shortSummary"] == "Alice and Bob aligned on v2 delivery."
    assert out["decisions"] == ["Ship v2 on Friday"]
    assert out["metrics"]["strategy"] == "map_reduce"
    assert out["metrics"]["totalChunks"] >= 2


def test_assistant_chat_accepts_workspace_and_meeting_scope():
    from unittest.mock import patch

    captured = {}

    def fake_answer(user_id, message, history, workspace_id=None, meeting_id=None):
        captured["args"] = {
            "user_id": user_id,
            "message": message,
            "workspace_id": workspace_id,
            "meeting_id": meeting_id,
        }
        return {
            "answer": "In Project Management (2026-12-16), the team chose an entropy-based score.",
            "sources": [{"meetingId": meeting_id or "m1", "title": "Project Management", "meetingDate": "2026-12-16", "excerpt": "entropy score"}],
        }

    orig_key = settings.internal_api_key
    settings.internal_api_key = "test-secret-key"
    try:
        with patch("app.routes.assistant.answer_question", side_effect=fake_answer):
            resp = client.post(
                "/ai/assistant/chat",
                headers={"x-internal-key": "test-secret-key"},
                json={
                    "userId": "00000000-0000-0000-0000-000000000010",
                    "workspaceId": "00000000-0000-0000-0000-000000000020",
                    "meetingId": "00000000-0000-0000-0000-000000000030",
                    "message": "What was decided?",
                    "history": [],
                },
            )
        assert resp.status_code == 200
        body = resp.json()
        assert "entropy-based score" in body["answer"]
        assert captured["args"]["workspace_id"] == "00000000-0000-0000-0000-000000000020"
        assert captured["args"]["meeting_id"] == "00000000-0000-0000-0000-000000000030"
    finally:
        settings.internal_api_key = orig_key



