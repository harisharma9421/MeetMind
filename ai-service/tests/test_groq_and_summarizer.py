"""Deterministic tests for Groq rate-limit management, 429 recovery, checkpointing, and resume."""

from __future__ import annotations

import json
import sys
import threading
import time
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from app.config import settings  # noqa: E402
from app.errors import OversizedRequestError, QuotaExhaustedError, ServiceError  # noqa: E402
from app.main import app  # noqa: E402
from app.services import llm_service  # noqa: E402
from app.services.groq_manager import (  # noqa: E402
    GroqRequestManager,
    classify_groq_error,
    groq_manager,
    parse_retry_delay_seconds,
)

client = TestClient(app)


class FakeRateLimitError(Exception):
    def __init__(self, msg: str, status_code: int = 429, headers: dict | None = None):
        super().__init__(msg)
        self.status_code = status_code
        self.response = SimpleNamespace(status_code=status_code, headers=headers or {})


def test_parse_retry_delay_exact_groq_3_0375_message():
    msg = (
        "Error code: 429 - {'error': {'message': 'Rate limit reached for model "
        "`openai/gpt-oss-120b` in organization `org_x` on tokens per minute (TPM): "
        "Limit 8000, Used 5019, Requested 3386. Please try again in 3.0375s.', "
        "'type': 'tokens', 'code': 'rate_limit_exceeded'}}"
    )
    delay = parse_retry_delay_seconds(msg)
    assert delay == pytest.approx(3.0375, abs=1e-4)

    kind, status, _, meta = classify_groq_error(FakeRateLimitError(msg, status_code=429))
    assert kind == "rate_limit"
    assert status == 429
    assert meta["retryAfter"] == pytest.approx(3.0375, abs=1e-4)


def test_reproduces_exact_8000_tpm_429_and_recovers_with_checkpoints(monkeypatch):
    """Exact reproduction: Limit 8000, Used 5019, Requested 3386, HTTP 429 retry 3.0375s."""
    groq_manager.reset_for_tests()
    orig_tpm = settings.groq_tpm_limit
    orig_ratio = settings.groq_token_safety_ratio
    settings.groq_tpm_limit = 8000
    settings.groq_token_safety_ratio = 0.85  # Safe budget = 6800

    # Verify rolling-window capacity check detects 5019 + 3386 > 6800 (and 8000) and waits cleanly
    mgr = GroqRequestManager()
    mgr.seed_usage_for_test(5019, age_seconds=59.5)  # Frees in ~0.55s
    wait_events = []
    t0 = time.perf_counter()
    out = mgr.execute(
        lambda: AIMessage(
            content="ok",
            usage_metadata={"input_tokens": 3000, "output_tokens": 386, "total_tokens": 3386},
        ),
        estimated_tokens=3386,
        progress_cb=wait_events.append,
    )
    elapsed = time.perf_counter() - t0
    assert elapsed >= 0.45
    assert any(ev.get("stage") == "waiting_for_api_capacity" for ev in wait_events)
    assert out["usage"]["total_tokens"] == 3386

    # Now verify unexpected HTTP 429 with 3.0375s message (sleeps mocked for fast deterministic unit test)
    sleep_calls = []
    monkeypatch.setattr(time, "sleep", lambda s: sleep_calls.append(s))

    mgr.reset_for_tests()
    attempts = {"n": 0}
    retry_events = []

    def flaky_429_call():
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise FakeRateLimitError(
                "Limit 8000, Used 5019, Requested 3386. Please try again in 3.0375s.",
                status_code=429,
                headers={"retry-after": "3.0375"},
            )
        return AIMessage(
            content='{"ok": true}',
            usage_metadata={"input_tokens": 2000, "output_tokens": 250, "total_tokens": 2250},
        )

    res = mgr.execute(flaky_429_call, estimated_tokens=3386, progress_cb=retry_events.append)
    assert attempts["n"] == 2
    assert res["retries"] == 1
    assert any(ev.get("stage") == "retrying_rate_limited" for ev in retry_events)
    assert sum(sleep_calls) >= 3.0
    assert mgr.snapshot()["rateLimit429Count"] == 1
    assert mgr.snapshot()["successfulRequestCount"] == 1

    settings.groq_tpm_limit = orig_tpm
    settings.groq_token_safety_ratio = orig_ratio


def test_oversized_auth_daily_quota_and_cancellation():
    mgr = GroqRequestManager()
    orig_tpm = settings.groq_tpm_limit
    settings.groq_tpm_limit = 8000
    try:
        with pytest.raises(OversizedRequestError):
            mgr.execute(lambda: AIMessage(content="x"), estimated_tokens=7500)

        with pytest.raises(ServiceError) as exc_auth:
            mgr.execute(
                lambda: (_ for _ in ()).throw(FakeRateLimitError("Invalid API Key", status_code=401)),
                estimated_tokens=500,
            )
        assert exc_auth.value.status_code == 401
        assert mgr.snapshot()["retryCount"] == 0

        with pytest.raises(QuotaExhaustedError):
            mgr.execute(
                lambda: (_ for _ in ()).throw(
                    FakeRateLimitError("Rate limit reached on tokens per day (TPD): Limit 100000", status_code=429)
                ),
                estimated_tokens=500,
            )

        with pytest.raises(ServiceError) as exc_cancel:
            mgr.execute(lambda: AIMessage(content="ok"), estimated_tokens=500, cancel_check=lambda: True)
        assert exc_cancel.value.status_code == 499
    finally:
        settings.groq_tpm_limit = orig_tpm


def test_priority_scheduling_puts_interactive_assistant_before_chunk_batch():
    mgr = GroqRequestManager()
    order: list[str] = []
    gate = threading.Event()

    def hold_slot():
        gate.wait(timeout=2.0)
        order.append("holder")
        return AIMessage(content="h", usage_metadata={"input_tokens": 50, "output_tokens": 50, "total_tokens": 100})

    def run_low():
        mgr.execute(
            lambda: (order.append("low"), AIMessage(content="l", usage_metadata={"input_tokens": 50, "output_tokens": 50, "total_tokens": 100}))[1],
            estimated_tokens=200,
            priority=4,
        )

    def run_high():
        mgr.execute(
            lambda: (order.append("high"), AIMessage(content="hi", usage_metadata={"input_tokens": 50, "output_tokens": 50, "total_tokens": 100}))[1],
            estimated_tokens=200,
            priority=1,
        )

    t_hold = threading.Thread(target=lambda: mgr.execute(hold_slot, estimated_tokens=200, priority=3))
    t_hold.start()
    time.sleep(0.05)
    t_low = threading.Thread(target=run_low)
    t_low.start()
    time.sleep(0.05)
    t_high = threading.Thread(target=run_high)
    t_high.start()
    time.sleep(0.05)
    gate.set()
    t_hold.join(timeout=3)
    t_low.join(timeout=3)
    t_high.join(timeout=3)

    assert order[0] == "holder"
    assert order.index("high") < order.index("low")


def test_resumable_summarization_reuses_completed_checkpoints(monkeypatch):
    """Simulate chunks 1-6 already saved in PostgreSQL checkpoints and resume from chunk 7 cleanly."""
    groq_manager.reset_for_tests()
    monkeypatch.setattr(time, "sleep", lambda _: None)

    long_transcript = "\n".join(
        f"[{i:02d}:00] Speaker {(i % 2) + 1}: Discussed sprint milestone {i} and agreed to deliver deliverable_{i}."
        for i in range(1, 280)
    )
    chunks = llm_service.chunk_transcript(
        long_transcript,
        chunk_tokens=800,
        overlap_tokens=settings.summary_chunk_overlap_tokens,
    )
    assert len(chunks) >= 7

    cached_rows = {}
    for ch in chunks[:6]:
        cached_rows[ch["chunkHash"]] = {
            "chunk_hash": ch["chunkHash"],
            "chunk_id": ch["chunkId"],
            "result_json": {
                "chunk_id": ch["chunkId"],
                "summary": f"Cached summary for {ch['chunkId']}.",
                "topics": [ch["chunkId"]],
                "decisions": [],
                "action_items": [],
                "commitments": [],
                "risks": [],
                "blockers": [],
                "open_questions": [],
                "evidence": [],
            },
        }

    saved_checkpoints = []
    chunk_calls = {"map": 0, "reduce": 0}
    chunk7_failed_once = {"done": False}

    def fake_build_llm(temperature=0.2, json_mode=False, model=None):
        def _invoke(inp):
            text = str(inp)
            if "Excerpt:" in text:
                if not chunk7_failed_once["done"]:
                    chunk7_failed_once["done"] = True
                    raise FakeRateLimitError(
                        "Limit 8000, Used 5019, Requested 3386. Please try again in 3.0375s.",
                        status_code=429,
                    )
                chunk_calls["map"] += 1
                return AIMessage(
                    content=json.dumps({
                        "chunk_id": f"chunk_{6 + chunk_calls['map']:03d}",
                        "summary": "Resumed excerpt summary.",
                        "topics": ["Resumed topic"],
                        "decisions": ["Keep checkpoint architecture"],
                        "action_items": [],
                        "commitments": [],
                        "risks": [],
                        "blockers": [],
                        "open_questions": [],
                        "evidence": ["Discuss milestone"],
                    }),
                    usage_metadata={"input_tokens": 800, "output_tokens": 120, "total_tokens": 920},
                )
            chunk_calls["reduce"] += 1
            return AIMessage(
                content=json.dumps({
                    "short_summary": "Resumed final executive summary.",
                    "detailed_summary": "All cached and newly processed excerpts consolidated cleanly.",
                    "discussion_points": ["Checkpoints"],
                    "decisions": ["Keep checkpoint architecture"],
                    "problems": [],
                    "future_plans": [],
                    "key_takeaways": ["Zero lost excerpts"],
                    "topics": ["Resilience"],
                    "open_questions": [],
                    "commitments": [],
                    "follow_ups": [],
                    "action_items": [],
                }),
                usage_metadata={"input_tokens": 900, "output_tokens": 200, "total_tokens": 1100},
            )

        return RunnableLambda(_invoke)

    fake_meeting = {
        "id": "00000000-0000-0000-0000-000000000111",
        "workspace_id": "00000000-0000-0000-0000-000000000222",
        "title": "57-Minute Recovery Test",
        "meeting_date": date(2026, 12, 16),
        "participants": "Speaker 1, Speaker 2",
        "transcript_text": long_transcript,
    }

    orig_chunk_tok = settings.summary_chunk_tokens
    settings.summary_chunk_tokens = 800
    events = []
    try:
        with patch.object(llm_service, "_load_meeting", return_value=fake_meeting):
            with patch.object(llm_service, "_load_segments", return_value=[]):
                with patch.object(llm_service, "_load_cached_checkpoints", return_value=cached_rows):
                    with patch.object(llm_service, "_save_chunk_checkpoint", side_effect=lambda **kw: saved_checkpoints.append(kw)):
                        with patch.object(llm_service, "build_llm", side_effect=fake_build_llm):
                            result = llm_service.summarize_meeting(
                                fake_meeting["id"],
                                "00000000-0000-0000-0000-000000000333",
                                progress_cb=events.append,
                            )
    finally:
        settings.summary_chunk_tokens = orig_chunk_tok

    assert result["shortSummary"] == "Resumed final executive summary."
    assert result["metrics"]["cachedChunks"] == 6
    assert chunk_calls["map"] == len(chunks) - 6
    assert len(saved_checkpoints) == len(chunks) - 6
    assert any(ev.get("stage") == "retrying_rate_limited" for ev in events)


def test_summarize_stream_emits_paused_on_daily_quota_exhaustion():
    orig_key = settings.internal_api_key
    settings.internal_api_key = "test-secret-key"
    try:
        with patch("app.routes.summarize.summarize_meeting", side_effect=QuotaExhaustedError("Daily quota reached.")):
            resp = client.post(
                "/ai/summarize/stream",
                headers={"x-internal-key": "test-secret-key"},
                json={"meetingId": "00000000-0000-0000-0000-000000000001", "userId": "00000000-0000-0000-0000-000000000002"},
            )
        assert resp.status_code == 200
        lines = [json.loads(ln) for ln in resp.text.strip().splitlines() if ln.strip()]
        assert any(ln.get("type") == "paused" and "Daily quota" in ln.get("detail", "") for ln in lines)
    finally:
        settings.internal_api_key = orig_key
