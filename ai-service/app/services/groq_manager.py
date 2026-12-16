"""Centralized Groq request manager with sliding-window TPM/RPM limits, priority scheduling,
token reservation, HTTP 429 retry recovery, adaptive concurrency, and live telemetry.
"""

from __future__ import annotations

import heapq
import logging
import math
import random
import re
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable

from app.config import settings
from app.errors import OversizedRequestError, QuotaExhaustedError, ServiceError

logger = logging.getLogger("meetmind.groq")

_RETRY_DURATION_RE = re.compile(
    r"(?:try again in|retry after|suggested retry delay:?)\s*"
    r"(?:(\d+(?:\.\d+)?)m\s*)?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|seconds?)?",
    re.IGNORECASE,
)


def estimate_tokens(text: str | None) -> int:
    """Conservative token estimator accounting for BPE variance without external network calls."""
    cleaned = str(text or "").strip()
    if not cleaned:
        return 0
    char_est = math.ceil(len(cleaned) / 3.3)
    word_est = math.ceil(len(cleaned.split()) * 1.38)
    return max(1, char_est, word_est)


def estimate_messages_tokens(messages: Any, expected_completion_tokens: int = 400) -> int:
    if isinstance(messages, str):
        base = estimate_tokens(messages) + 16
    elif isinstance(messages, (list, tuple)):
        base = 12
        for msg in messages:
            if isinstance(msg, dict):
                base += estimate_tokens(msg.get("content")) + 10
            elif isinstance(msg, (tuple, list)) and len(msg) >= 2:
                base += estimate_tokens(str(msg[1])) + 10
            else:
                base += estimate_tokens(getattr(msg, "content", str(msg))) + 10
    else:
        base = estimate_tokens(str(messages)) + 16
    return base + max(0, int(expected_completion_tokens))


def parse_retry_delay_seconds(message: str, headers: dict[str, Any] | None = None) -> float | None:
    """Extract retry delay in seconds from HTTP headers or Groq error message."""
    if headers:
        norm = {str(k).lower(): str(v) for k, v in headers.items()}
        for header_name in ("retry-after", "x-ratelimit-reset-tokens", "x-ratelimit-reset-requests"):
            raw = norm.get(header_name)
            if not raw:
                continue
            parsed = _parse_duration_str(raw)
            if parsed is not None and parsed > 0:
                return parsed

    match = _RETRY_DURATION_RE.search(str(message or ""))
    if not match:
        return None
    mins = float(match.group(1) or 0.0)
    val = float(match.group(2) or 0.0)
    unit = (match.group(3) or "s").lower()
    if unit.startswith("ms"):
        return max(0.05, val / 1000.0)
    return max(0.05, mins * 60.0 + val)


def _parse_duration_str(raw: str) -> float | None:
    text = raw.strip().lower()
    try:
        return float(text)
    except ValueError:
        pass
    m = re.match(r"^(?:(\d+(?:\.\d+)?)m)?\s*(\d+(?:\.\d+)?)\s*(ms|s)?$", text)
    if not m:
        return None
    mins = float(m.group(1) or 0.0)
    secs = float(m.group(2) or 0.0)
    unit = m.group(3) or "s"
    if unit == "ms":
        return secs / 1000.0
    return mins * 60.0 + secs


def classify_groq_error(exc: Exception) -> tuple[str, int, str, dict[str, Any]]:
    """Classify provider exceptions into recoverable vs permanent failure modes."""
    msg = str(exc)
    low = msg.lower()
    status = getattr(exc, "status_code", None)
    resp = getattr(exc, "response", None)
    headers = dict(getattr(resp, "headers", {}) or {}) if resp is not None else {}
    if status is None and resp is not None:
        status = getattr(resp, "status_code", None)

    retry_delay = parse_retry_delay_seconds(msg, headers)

    if status == 429 or "rate_limit_exceeded" in low or "rate limit" in low:
        if any(marker in low for marker in ("tokens per day", "requests per day", "tpd", "rpd", "daily quota")):
            return ("daily_quota", 429, msg, {"retryAfter": retry_delay, "headers": headers})
        return ("rate_limit", 429, msg, {"retryAfter": retry_delay, "headers": headers})

    if status in (401, 403) or "invalid api key" in low or "authentication" in low:
        return ("auth_error", int(status or 401), "Invalid or unauthorized Groq API credentials.", {})

    if status == 400 or "invalid_request_error" in low:
        if "model_not_found" in low or "does not exist" in low:
            return ("invalid_model", 400, f"Invalid Groq model configuration: {msg}", {})
        return ("bad_request", 400, f"Groq rejected the request parameters: {msg}", {})

    if status in (500, 502, 503, 504) or any(t in low for t in ("timeout", "timed out", "connection", "temporarily unavailable")):
        return ("transient", int(status or 503), msg, {"retryAfter": retry_delay})

    return ("unknown", int(status or 502), msg, {"retryAfter": retry_delay})


@dataclass
class _WindowEntry:
    ts: float
    tokens: int
    requests: int = 1


@dataclass(order=True)
class _QueuedWaiter:
    priority: int
    seq: int
    event: threading.Event = field(compare=False)
    cancelled: bool = field(default=False, compare=False)


class GroqRequestManager:
    """Shared sliding-window rate limiter, token reserver, retry engine, and telemetry tracker."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._cond = threading.Condition(self._lock)
        self._window: deque[_WindowEntry] = deque()
        self._reserved_tokens: dict[str, int] = {}
        self._active_requests: int = 0
        self._waiters: list[_QueuedWaiter] = []
        self._seq_counter: int = 0
        self._cooldown_until: float = 0.0

        # Provider header observations (if reported)
        self._header_limit_tpm: int | None = None
        self._header_remaining_tpm: int | None = None
        self._header_limit_rpm: int | None = None
        self._header_remaining_rpm: int | None = None
        self._header_updated_at: float | None = None

        # Telemetry metrics
        self._current_concurrency: int = max(1, settings.groq_max_concurrency)
        self._rate_limit_429_count: int = 0
        self._retry_count: int = 0
        self._successful_requests: int = 0
        self._failed_requests: int = 0
        self._cache_hits: int = 0
        self._total_latency_ms: float = 0.0
        self._total_prompt_tokens: int = 0
        self._total_completion_tokens: int = 0
        self._total_reasoning_tokens: int = 0

    def reset_for_tests(self) -> None:
        with self._cond:
            self._window.clear()
            self._reserved_tokens.clear()
            self._active_requests = 0
            self._waiters.clear()
            self._cooldown_until = 0.0
            self._header_limit_tpm = None
            self._header_remaining_tpm = None
            self._header_limit_rpm = None
            self._header_remaining_rpm = None
            self._header_updated_at = None
            self._current_concurrency = max(1, settings.groq_max_concurrency)
            self._rate_limit_429_count = 0
            self._retry_count = 0
            self._successful_requests = 0
            self._failed_requests = 0
            self._cache_hits = 0
            self._total_latency_ms = 0.0
            self._total_prompt_tokens = 0
            self._total_completion_tokens = 0
            self._total_reasoning_tokens = 0
            self._cond.notify_all()

    def record_cache_hit(self, count: int = 1) -> None:
        with self._lock:
            self._cache_hits += max(1, int(count))

    @property
    def tpm_limit(self) -> int:
        with self._lock:
            return max(1000, self._header_limit_tpm or settings.groq_tpm_limit)

    @property
    def rpm_limit(self) -> int:
        with self._lock:
            return max(1, self._header_limit_rpm or settings.groq_rpm_limit)

    @property
    def internal_tpm_budget(self) -> int:
        ratio = min(0.98, max(0.4, settings.groq_token_safety_ratio))
        return max(512, int(self.tpm_limit * ratio))

    def _prune_window_locked(self, now: float) -> None:
        cutoff = now - 60.0
        while self._window and self._window[0].ts <= cutoff:
            self._window.popleft()

    def _consumed_last_60s_locked(self, now: float) -> tuple[int, int]:
        self._prune_window_locked(now)
        toks = sum(e.tokens for e in self._window)
        reqs = sum(e.requests for e in self._window)
        return toks, reqs

    def _wait_for_capacity(
        self,
        reservation_id: str,
        estimated_tokens: int,
        priority: int,
        progress_cb: Callable[[dict], None] | None = None,
        cancel_check: Callable[[], bool] | None = None,
    ) -> None:
        budget = self.internal_tpm_budget
        if estimated_tokens > budget:
            raise OversizedRequestError(
                f"Single request estimated at {estimated_tokens} tokens exceeds safe internal TPM budget ({budget}). Split the chunk smaller.",
                estimated_tokens=estimated_tokens,
                budget_tokens=budget,
            )

        with self._cond:
            self._seq_counter += 1
            waiter = _QueuedWaiter(priority=priority, seq=self._seq_counter, event=threading.Event())
            heapq.heappush(self._waiters, waiter)

            try:
                while True:
                    if cancel_check and cancel_check():
                        raise ServiceError("Groq request cancelled by user.", 499, code="cancelled")

                    now = time.monotonic()
                    consumed_toks, consumed_reqs = self._consumed_last_60s_locked(now)
                    reserved_sum = sum(self._reserved_tokens.values())
                    projected_toks = consumed_toks + reserved_sum

                    # Fair priority check: only highest-priority live waiter proceeds when resources are tight
                    while self._waiters and self._waiters[0].cancelled:
                        heapq.heappop(self._waiters)
                    is_head = not self._waiters or self._waiters[0] is waiter

                    cooldown_rem = max(0.0, self._cooldown_until - now)
                    has_slot = self._active_requests < self._current_concurrency
                    has_tpm = (projected_toks + estimated_tokens) <= budget
                    has_rpm = (consumed_reqs + self._active_requests + 1) <= self.rpm_limit

                    if is_head and cooldown_rem <= 0.0 and has_slot and has_tpm and has_rpm:
                        if self._waiters and self._waiters[0] is waiter:
                            heapq.heappop(self._waiters)
                        self._active_requests += 1
                        self._reserved_tokens[reservation_id] = estimated_tokens
                        self._cond.notify_all()
                        return

                    # Compute exact wakeup duration from cooldown or oldest rolling-window expiry
                    wait_secs = 0.5
                    if cooldown_rem > 0.0:
                        wait_secs = cooldown_rem
                    elif not has_tpm or not has_rpm:
                        if self._window:
                            oldest_expiry = (self._window[0].ts + 60.05) - now
                            wait_secs = max(0.2, min(oldest_expiry, 10.0))
                        else:
                            wait_secs = 0.5

                    if progress_cb and (cooldown_rem > 0.25 or not has_tpm):
                        try:
                            progress_cb({
                                "stage": "waiting_for_api_capacity",
                                "retryAfterSeconds": round(wait_secs, 1),
                                "estimatedAvailableTokens": max(0, budget - projected_toks),
                                "message": f"Waiting {max(1, math.ceil(wait_secs))}s for Groq API token capacity",
                            })
                        except Exception:
                            pass

                    self._cond.wait(timeout=min(wait_secs, 2.0))
            finally:
                waiter.cancelled = True
                self._cond.notify_all()

    def _release_and_reconcile(
        self,
        reservation_id: str,
        actual_tokens: int | None,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        reasoning_tokens: int = 0,
        latency_ms: float = 0.0,
        headers: dict[str, Any] | None = None,
        succeeded: bool = True,
    ) -> None:
        now = time.monotonic()
        with self._cond:
            reserved = self._reserved_tokens.pop(reservation_id, 0)
            self._active_requests = max(0, self._active_requests - 1)
            recorded_tokens = max(0, int(actual_tokens if actual_tokens is not None else reserved))
            if recorded_tokens > 0 or succeeded:
                self._window.append(_WindowEntry(ts=now, tokens=recorded_tokens, requests=1))
            self._prune_window_locked(now)

            if succeeded:
                self._successful_requests += 1
                self._total_latency_ms += max(0.0, latency_ms)
                self._total_prompt_tokens += max(0, int(prompt_tokens))
                self._total_completion_tokens += max(0, int(completion_tokens))
                self._total_reasoning_tokens += max(0, int(reasoning_tokens))

                # Conservatively adapt concurrency upward only when enabled and headroom is comfortable
                if (
                    settings.groq_adaptive_concurrency
                    and self._cooldown_until <= now
                    and self._current_concurrency < max(1, settings.groq_max_concurrency)
                ):
                    consumed, _ = self._consumed_last_60s_locked(now)
                    if consumed < self.internal_tpm_budget * 0.5:
                        self._current_concurrency += 1
            else:
                self._failed_requests += 1

            if headers:
                self._ingest_headers_locked(headers, now)
            self._cond.notify_all()

    def _ingest_headers_locked(self, headers: dict[str, Any], now: float) -> None:
        norm = {str(k).lower(): str(v) for k, v in headers.items()}
        for key, attr in (
            ("x-ratelimit-limit-tokens", "_header_limit_tpm"),
            ("x-ratelimit-remaining-tokens", "_header_remaining_tpm"),
            ("x-ratelimit-limit-requests", "_header_limit_rpm"),
            ("x-ratelimit-remaining-requests", "_header_remaining_rpm"),
        ):
            if key in norm:
                try:
                    setattr(self, attr, int(float(norm[key])))
                    self._header_updated_at = now
                except ValueError:
                    pass

    def _apply_rate_limit_cooldown(self, delay_seconds: float, headers: dict[str, Any] | None = None) -> float:
        jitter = random.uniform(0.15, 0.55)
        total_wait = min(settings.groq_retry_max_delay_seconds, max(0.25, delay_seconds + jitter))
        now = time.monotonic()
        with self._cond:
            self._rate_limit_429_count += 1
            self._cooldown_until = max(self._cooldown_until, now + total_wait)
            # Immediately clamp adaptive concurrency back down to 1 on rate limit
            self._current_concurrency = 1
            if headers:
                self._ingest_headers_locked(headers, now)
            self._cond.notify_all()
        return total_wait

    def seed_usage_for_test(self, tokens_used: int, age_seconds: float = 1.0) -> None:
        """Seed rolling-window token consumption cleanly for deterministic unit testing."""
        now = time.monotonic()
        with self._cond:
            self._window.append(_WindowEntry(ts=now - age_seconds, tokens=max(0, int(tokens_used)), requests=1))
            self._cond.notify_all()

    def build_chat_model(
        self,
        model: str | None = None,
        temperature: float = 0.2,
        json_mode: bool = False,
        max_tokens: int | None = None,
    ):
        if not settings.groq_api_key:
            raise ServiceError(
                "Groq API key is not configured. Add GROQ_API_KEY to ai-service/.env and restart the AI service. "
                "MeetMind will not replace a failed model call with a made-up summary.",
                503,
            )
        try:
            from langchain_groq import ChatGroq
        except ImportError as exc:
            raise ServiceError(
                "LangChain's Groq package is missing. Install ai-service/requirements.txt.",
                503,
            ) from exc

        chosen_model = (model or settings.groq_model).strip()
        options: dict[str, Any] = {
            "model": chosen_model,
            "groq_api_key": settings.groq_api_key,
            "temperature": temperature,
            "max_tokens": int(max_tokens) if max_tokens else 2048,
            "reasoning_format": "hidden",
            "max_retries": 0,  # Disable SDK retries so GroqRequestManager owns backoff & accounting cleanly
            "timeout": 90.0,
        }
        if "gpt-oss" in chosen_model.lower():
            options["reasoning_effort"] = "low"
        if json_mode:
            options["model_kwargs"] = {"response_format": {"type": "json_object"}}
        return ChatGroq(**options)

    def execute(
        self,
        fn: Callable[[], Any],
        *,
        estimated_tokens: int,
        priority: int = 3,
        progress_cb: Callable[[dict], None] | None = None,
        cancel_check: Callable[[], bool] | None = None,
        max_retries: int | None = None,
    ) -> dict[str, Any]:
        """Execute a Groq call through token reservation, priority queuing, and 429 retry recovery."""
        retries_allowed = settings.groq_max_retries if max_retries is None else max(0, int(max_retries))
        attempt = 0

        while True:
            if cancel_check and cancel_check():
                raise ServiceError("Groq request cancelled by user.", 499, code="cancelled")

            res_id = f"req-{time.monotonic_ns()}-{attempt}"
            self._wait_for_capacity(
                res_id,
                estimated_tokens=estimated_tokens,
                priority=priority,
                progress_cb=progress_cb,
                cancel_check=cancel_check,
            )

            t0 = time.perf_counter()
            try:
                result = fn()
                latency_ms = (time.perf_counter() - t0) * 1000.0
                usage = _extract_usage(result)
                # Note: Groq completion_tokens already includes reasoning_tokens when reported.
                total_toks = usage["total_tokens"] or (usage["prompt_tokens"] + usage["completion_tokens"]) or estimated_tokens
                self._release_and_reconcile(
                    res_id,
                    actual_tokens=total_toks,
                    prompt_tokens=usage["prompt_tokens"],
                    completion_tokens=usage["completion_tokens"],
                    reasoning_tokens=usage["reasoning_tokens"],
                    latency_ms=latency_ms,
                    headers=usage.get("headers"),
                    succeeded=True,
                )
                return {
                    "response": result,
                    "usage": usage,
                    "latencyMs": round(latency_ms, 2),
                    "retries": attempt,
                }
            except Exception as exc:
                latency_ms = (time.perf_counter() - t0) * 1000.0
                kind, status_code, detail, meta = classify_groq_error(exc)
                self._release_and_reconcile(
                    res_id,
                    actual_tokens=0 if kind == "rate_limit" else None,
                    latency_ms=latency_ms,
                    headers=meta.get("headers"),
                    succeeded=False,
                )

                if kind == "daily_quota":
                    raise QuotaExhaustedError(
                        f"Groq daily quota exhausted. Completed checkpoints were preserved so you can resume later. ({detail})",
                        details={"retryAfter": meta.get("retryAfter")},
                    ) from exc

                if kind in ("auth_error", "invalid_model", "bad_request"):
                    raise ServiceError(detail, status_code, code=kind) from exc

                if kind in ("rate_limit", "transient") and attempt < retries_allowed:
                    attempt += 1
                    with self._lock:
                        self._retry_count += 1
                    suggested = meta.get("retryAfter")
                    base_delay = (
                        float(suggested)
                        if suggested is not None
                        else min(
                            settings.groq_retry_max_delay_seconds,
                            settings.groq_retry_base_delay_seconds * (2 ** (attempt - 1)),
                        )
                    )
                    wait_secs = self._apply_rate_limit_cooldown(base_delay, headers=meta.get("headers"))
                    logger.warning(
                        "Groq %s (attempt %d/%d). Waiting %.2fs before retry: %s",
                        kind,
                        attempt,
                        retries_allowed,
                        wait_secs,
                        detail,
                    )
                    if progress_cb:
                        try:
                            progress_cb({
                                "stage": "retrying_rate_limited" if kind == "rate_limit" else "retrying_transient",
                                "retryAfterSeconds": round(wait_secs, 1),
                                "attempt": attempt,
                                "maxRetries": retries_allowed,
                                "message": (
                                    f"API rate limit reached. Automatically retrying in {max(1, math.ceil(wait_secs))} seconds."
                                    if kind == "rate_limit"
                                    else f"Temporary API interruption. Retrying in {max(1, math.ceil(wait_secs))} seconds."
                                ),
                            })
                        except Exception:
                            pass

                    # Interruptible wait so cancellation responds promptly
                    deadline = time.monotonic() + wait_secs
                    while time.monotonic() < deadline:
                        if cancel_check and cancel_check():
                            raise ServiceError("Groq request cancelled by user.", 499, code="cancelled")
                        time.sleep(min(0.25, max(0.05, deadline - time.monotonic())))
                    continue

                raise ServiceError(
                    f"Groq API error after {attempt} retries: {detail}",
                    status_code if status_code in (400, 401, 403, 429, 502, 503, 504) else 502,
                    code=kind,
                ) from exc

    def snapshot(self) -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            consumed_60s, reqs_60s = self._consumed_last_60s_locked(now)
            reserved = sum(self._reserved_tokens.values())
            budget = self.internal_tpm_budget
            cooldown_rem = max(0.0, self._cooldown_until - now)
            avg_lat = (
                round(self._total_latency_ms / self._successful_requests, 2)
                if self._successful_requests > 0
                else 0.0
            )
            return {
                "activeMapModel": settings.groq_summary_map_model or settings.groq_model,
                "activeReduceModel": settings.groq_summary_reduce_model or settings.groq_model,
                "fallbackModel": settings.groq_fallback_model,
                "configuredTpmLimit": settings.groq_tpm_limit,
                "internalTpmBudget": budget,
                "configuredRpmLimit": settings.groq_rpm_limit,
                "safetyRatio": settings.groq_token_safety_ratio,
                "currentConcurrency": self._current_concurrency,
                "adaptiveConcurrencyEnabled": settings.groq_adaptive_concurrency,
                "estimatedConsumedTokensLast60s": consumed_60s,
                "reservedTokens": reserved,
                "estimatedAvailableTokens": max(0, budget - consumed_60s - reserved),
                "estimatedRequestsLast60s": reqs_60s,
                "providerHeaderLimitTpm": self._header_limit_tpm,
                "providerHeaderRemainingTpm": self._header_remaining_tpm,
                "providerHeaderLimitRpm": self._header_limit_rpm,
                "providerHeaderRemainingRpm": self._header_remaining_rpm,
                "activeRequests": self._active_requests,
                "pendingRequests": len([w for w in self._waiters if not w.cancelled]),
                "cooldownRemainingSeconds": round(cooldown_rem, 2),
                "rateLimit429Count": self._rate_limit_429_count,
                "retryCount": self._retry_count,
                "successfulRequestCount": self._successful_requests,
                "failedRequestCount": self._failed_requests,
                "cacheHitCount": self._cache_hits,
                "avgLatencyMs": avg_lat,
                "totalPromptTokens": self._total_prompt_tokens,
                "totalCompletionTokens": self._total_completion_tokens,
                "totalReasoningTokens": self._total_reasoning_tokens,
            }


def _extract_usage(response: Any) -> dict[str, Any]:
    usage_meta = getattr(response, "usage_metadata", None) or {}
    resp_meta = getattr(response, "response_metadata", None) or {}
    token_usage = resp_meta.get("token_usage") or {}

    prompt_tokens = int(
        usage_meta.get("input_tokens")
        or token_usage.get("prompt_tokens")
        or 0
    )
    completion_tokens = int(
        usage_meta.get("output_tokens")
        or token_usage.get("completion_tokens")
        or 0
    )
    total_tokens = int(
        usage_meta.get("total_tokens")
        or token_usage.get("total_tokens")
        or (prompt_tokens + completion_tokens)
    )

    output_details = usage_meta.get("output_token_details") or token_usage.get("completion_tokens_details") or {}
    reasoning_tokens = int(output_details.get("reasoning") or output_details.get("reasoning_tokens") or 0)
    headers = resp_meta.get("headers") if isinstance(resp_meta.get("headers"), dict) else None

    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "reasoning_tokens": reasoning_tokens,
        "headers": headers,
    }


groq_manager = GroqRequestManager()
