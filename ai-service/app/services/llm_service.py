"""Token-aware, checkpointed, rate-limited meeting summarization & structured extraction."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Callable

from app.config import settings
from app.db import execute, fetch_all, fetch_one, parse_uuid
from app.errors import OversizedRequestError, QuotaExhaustedError, ServiceError
from app.prompts.summarize import (
    MAP_HUMAN,
    MAP_SYSTEM,
    PROMPT_VERSION,
    REDUCE_BATCH_HUMAN,
    REDUCE_BATCH_SYSTEM,
    SUMMARY_HUMAN,
    SUMMARY_SYSTEM,
)
from app.services.date_resolver import NOT_SPECIFIED, resolve_deadline
from app.services.groq_manager import estimate_messages_tokens, estimate_tokens, groq_manager
from app.services.text_utils import content_to_text, iso_date

logger = logging.getLogger("meetmind.llm")

SCHEMA_VERSION = "v2"

GENERIC_OWNERS = {
    "the team", "team", "everyone", "someone", "somebody", "we", "they",
    "user", "users", "speaker", "unidentified", "person", "owner",
}
PRIORITY_WORDS = {
    "low": "Low",
    "medium": "Medium",
    "high": "High",
    "urgent": "Urgent",
}


def require_groq():
    if not settings.groq_api_key:
        raise ServiceError(
            "Groq API key is not configured. Add GROQ_API_KEY to ai-service/.env and restart the AI service. "
            "MeetMind will not replace a failed model call with a made-up summary.",
            503,
        )


def build_llm(temperature=0.2, json_mode=False, model=None):
    return groq_manager.build_chat_model(model=model, temperature=temperature, json_mode=json_mode)


def _parse_json(text):
    cleaned = str(text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
        cleaned = re.sub(r"```$", "", cleaned).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("The model did not return JSON.")
    return json.loads(cleaned[start : end + 1])


def _load_meeting(meeting_id, user_id):
    meeting_uuid = parse_uuid(meeting_id, "Meeting")
    user_uuid = parse_uuid(user_id, "User")
    row = fetch_one(
        """
        SELECT m.id, m.workspace_id, m.title, m.meeting_date, t.transcript_text,
               r.duration_seconds,
               COALESCE(
                 (SELECT string_agg(p.participant_name, ', ' ORDER BY p.participant_name)
                  FROM participants p WHERE p.meeting_id = m.id),
                 ''
               ) AS participants
        FROM meetings m
        LEFT JOIN transcripts t ON t.meeting_id = m.id
        LEFT JOIN recordings r ON r.meeting_id = m.id
        WHERE m.id = %s AND (m.user_id = %s OR EXISTS (
          SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s
        ))
        """,
        (meeting_uuid, user_uuid, user_uuid),
    )
    if not row:
        raise ServiceError("Meeting not found for this user.", 404)
    if not (row.get("transcript_text") or "").strip():
        raise ServiceError("This meeting does not have a transcript yet.", 400)
    return row


def _load_segments(meeting_id: str) -> list[dict[str, Any]]:
    try:
        rows = fetch_all(
            """
            SELECT ts.id::text AS id, ts.segment_index, ts.start_ms, ts.end_ms, ts.text,
                   COALESCE(s.display_name, s.speaker_key) AS speaker_label
            FROM transcript_segments ts
            LEFT JOIN speakers s ON s.id = ts.speaker_id
            WHERE ts.meeting_id = %s
            ORDER BY ts.segment_index ASC, ts.start_ms ASC
            """,
            (meeting_id,),
        )
        return [dict(r) for r in rows]
    except Exception:
        return []


def _format_ms(ms: int | None) -> str:
    if ms is None:
        return "00:00"
    sec = max(0, int(ms // 1000))
    return f"{sec // 60:02d}:{sec % 60:02d}"


def chunk_transcript(
    transcript: str,
    segments: list[dict[str, Any]] | None = None,
    *,
    chunk_tokens: int | None = None,
    overlap_tokens: int | None = None,
) -> list[dict[str, Any]]:
    """Split transcript into token-budgeted chunks preserving speaker & segment boundaries."""
    target_toks = max(400, int(chunk_tokens or settings.summary_chunk_tokens))
    overlap_toks = max(0, min(target_toks // 3, int(overlap_tokens if overlap_tokens is not None else settings.summary_chunk_overlap_tokens)))

    if segments:
        lines: list[dict[str, Any]] = []
        for seg in segments:
            text = str(seg.get("text") or "").strip()
            if not text:
                continue
            spk = str(seg.get("speaker_label") or "").strip()
            formatted = f"[{_format_ms(seg.get('start_ms'))}] {spk}: {text}" if spk else f"[{_format_ms(seg.get('start_ms'))}] {text}"
            lines.append({
                "id": seg.get("id"),
                "start_ms": seg.get("start_ms"),
                "end_ms": seg.get("end_ms"),
                "speaker": spk,
                "text": formatted,
                "tokens": estimate_tokens(formatted),
            })
    else:
        raw_lines = [ln.strip() for ln in re.split(r"(?:\n+|(?<=[.!?])\s+)", transcript) if ln.strip()]
        lines = [
            {
                "id": None,
                "start_ms": None,
                "end_ms": None,
                "speaker": None,
                "text": ln,
                "tokens": estimate_tokens(ln),
            }
            for ln in raw_lines
        ]

    # Guard against monolithic single lines exceeding target_toks
    normalized_lines: list[dict[str, Any]] = []
    max_line_chars = int(target_toks * 2.8)
    for item in lines:
        if item["tokens"] <= target_toks:
            normalized_lines.append(item)
        else:
            txt = item["text"]
            for i in range(0, len(txt), max_line_chars):
                piece = txt[i : i + max_line_chars]
                normalized_lines.append({
                    **item,
                    "text": piece,
                    "tokens": estimate_tokens(piece),
                })

    chunks: list[dict[str, Any]] = []
    idx = 0
    chunk_num = 1
    while idx < len(normalized_lines):
        acc: list[dict[str, Any]] = []
        acc_toks = 0
        cursor = idx
        while cursor < len(normalized_lines):
            nxt = normalized_lines[cursor]
            if acc and (acc_toks + nxt["tokens"] > target_toks):
                break
            acc.append(nxt)
            acc_toks += nxt["tokens"]
            cursor += 1

        chunk_text = "\n".join(x["text"] for x in acc)
        speakers = sorted({x["speaker"] for x in acc if x.get("speaker")})
        seg_ids = [x["id"] for x in acc if x.get("id")]
        start_ms = next((x["start_ms"] for x in acc if x.get("start_ms") is not None), None)
        end_ms = next((x["end_ms"] for x in reversed(acc) if x.get("end_ms") is not None), None)
        chunks.append({
            "chunkId": f"chunk_{chunk_num:03d}",
            "chunkIndex": chunk_num - 1,
            "startMs": start_ms,
            "endMs": end_ms,
            "timeRange": f"{_format_ms(start_ms)}-{_format_ms(end_ms)}" if start_ms is not None else f"part {chunk_num}",
            "speakers": speakers,
            "segmentIds": seg_ids,
            "estimatedTokens": estimate_tokens(chunk_text),
            "chunkHash": hashlib.sha256(chunk_text.encode("utf-8")).hexdigest(),
            "text": chunk_text,
        })
        chunk_num += 1

        if cursor >= len(normalized_lines):
            break

        # Step backward by overlap_toks while ensuring forward progress of >= 1 line
        back_toks = 0
        next_idx = cursor
        while next_idx > idx + 1 and back_toks < overlap_toks:
            next_idx -= 1
            back_toks += normalized_lines[next_idx]["tokens"]
        idx = max(idx + 1, next_idx)

    return chunks


def _string_list(value, limit=25):
    if not isinstance(value, list):
        return []
    items = []
    seen = set()
    for item in value:
        text = str(item or "").strip()
        low = text.lower()
        if text and low != "not specified" and low not in seen:
            seen.add(low)
            items.append(text[:500])
    return items[:limit]


def _grounded(phrase, transcript):
    if not phrase or phrase.strip().lower() == NOT_SPECIFIED.lower():
        return True
    return phrase.strip().lower() in transcript.lower()


def _clean_owner(value, transcript):
    owner = str(value or "").strip()
    if not owner or owner.lower() in GENERIC_OWNERS or owner.lower() == NOT_SPECIFIED.lower():
        return NOT_SPECIFIED
    if owner.lower() not in transcript.lower():
        return NOT_SPECIFIED
    return owner[:120]


def _clean_priority(value, transcript):
    word = str(value or "").strip().lower()
    label = PRIORITY_WORDS.get(word)
    if not label or word not in transcript.lower():
        return NOT_SPECIFIED
    return label


def _clean_items(raw_items, transcript, meeting_date):
    if not isinstance(raw_items, list):
        return []
    cleaned = []
    seen_tasks = set()
    for raw in raw_items[:30]:
        if not isinstance(raw, dict):
            continue
        task = str(raw.get("task") or "").strip()
        if not task:
            continue
        key = re.sub(r"\s+", " ", task.lower())
        if key in seen_tasks:
            continue
        seen_tasks.add(key)
        deadline_phrase = str(raw.get("deadline") or "").strip() or NOT_SPECIFIED
        if not _grounded(deadline_phrase, transcript):
            deadline_phrase = NOT_SPECIFIED
        if deadline_phrase == NOT_SPECIFIED:
            deadline_label, deadline_date = NOT_SPECIFIED, None
        else:
            deadline_label, deadline_date = resolve_deadline(deadline_phrase, meeting_date)
        cleaned.append({
            "task": task[:1000],
            "assignedTo": _clean_owner(raw.get("assigned_to"), transcript),
            "deadline": deadline_label,
            "deadlineDate": deadline_date.isoformat() if deadline_date else None,
            "priority": _clean_priority(raw.get("priority"), transcript),
        })
    return cleaned


def _config_hash(map_model: str, reduce_model: str, chunk_tokens: int, overlap_tokens: int) -> str:
    raw = f"{map_model}|{reduce_model}|{chunk_tokens}|{overlap_tokens}|{PROMPT_VERSION}|{SCHEMA_VERSION}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _load_cached_checkpoints(meeting_id: str, workspace_id: str | None, transcript_hash: str, cfg_hash: str) -> dict[str, dict[str, Any]]:
    if not settings.summary_checkpoint_enabled or not settings.summary_cache_enabled or not workspace_id:
        return {}
    try:
        rows = fetch_all(
            """
            SELECT chunk_hash, chunk_id, result_json, input_tokens, output_tokens, reasoning_tokens, retry_count, duration_ms
            FROM summarization_checkpoints
            WHERE meeting_id = %s AND workspace_id = %s AND transcript_hash = %s AND config_hash = %s AND status = 'completed'
            """,
            (meeting_id, workspace_id, transcript_hash, cfg_hash),
        )
        return {r["chunk_hash"]: dict(r) for r in rows}
    except Exception as exc:
        logger.debug("Checkpoint cache lookup skipped: %s", exc)
        return {}


def _save_chunk_checkpoint(
    *,
    workspace_id: str | None,
    meeting_id: str,
    job_id: str | None,
    chunk: dict[str, Any],
    transcript_hash: str,
    model_name: str,
    cfg_hash: str,
    status: str,
    result_json: dict[str, Any],
    input_tokens: int = 0,
    output_tokens: int = 0,
    reasoning_tokens: int = 0,
    retry_count: int = 0,
    duration_ms: float = 0.0,
    error_message: str | None = None,
) -> None:
    if not settings.summary_checkpoint_enabled or not workspace_id:
        return
    try:
        execute(
            """
            INSERT INTO summarization_checkpoints (
              workspace_id, meeting_id, job_id, chunk_id, chunk_index, start_ms, end_ms,
              transcript_hash, chunk_hash, model_name, prompt_version, schema_version,
              config_hash, status, result_json, input_tokens, output_tokens, reasoning_tokens,
              retry_count, duration_ms, error_message, completed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, NOW())
            ON CONFLICT (meeting_id, transcript_hash, chunk_hash, config_hash) DO UPDATE
            SET job_id = EXCLUDED.job_id,
                status = EXCLUDED.status,
                result_json = EXCLUDED.result_json,
                input_tokens = EXCLUDED.input_tokens,
                output_tokens = EXCLUDED.output_tokens,
                reasoning_tokens = EXCLUDED.reasoning_tokens,
                retry_count = EXCLUDED.retry_count,
                duration_ms = EXCLUDED.duration_ms,
                error_message = EXCLUDED.error_message,
                completed_at = NOW()
            """,
            (
                workspace_id,
                meeting_id,
                job_id,
                chunk["chunkId"],
                chunk["chunkIndex"],
                chunk.get("startMs"),
                chunk.get("endMs"),
                transcript_hash,
                chunk["chunkHash"],
                model_name,
                PROMPT_VERSION,
                SCHEMA_VERSION,
                cfg_hash,
                status,
                json.dumps(result_json),
                input_tokens,
                output_tokens,
                reasoning_tokens,
                retry_count,
                duration_ms,
                error_message,
            ),
        )
    except Exception as exc:
        logger.warning("Failed to persist chunk checkpoint %s: %s", chunk["chunkId"], exc)


def _invoke_json_step(
    *,
    llm,
    system_prompt: str,
    human_prompt: str,
    max_completion_tokens: int,
    priority: int,
    progress_cb: Callable[[dict], None] | None,
    cancel_check: Callable[[], bool] | None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    from langchain_core.messages import HumanMessage, SystemMessage

    messages = [SystemMessage(content=system_prompt), HumanMessage(content=human_prompt)]
    est = estimate_messages_tokens(messages, expected_completion_tokens=max_completion_tokens)
    try:
        res = groq_manager.execute(
            lambda: llm.invoke(messages),
            estimated_tokens=est,
            priority=priority,
            progress_cb=progress_cb,
            cancel_check=cancel_check,
        )
    except ServiceError as exc:
        msg = str(exc)
        if "json_validate_failed" in msg or "Failed to generate JSON" in msg:
            logger.warning("Groq strict JSON validation failed (%s); retrying cleanly without strict response_format.", msg)
            fallback_llm = build_llm(temperature=0.1, json_mode=False)
            res = groq_manager.execute(
                lambda: fallback_llm.invoke(messages),
                estimated_tokens=est,
                priority=priority,
                progress_cb=progress_cb,
                cancel_check=cancel_check,
            )
        else:
            raise
    raw_text = content_to_text(res["response"].content)
    try:
        parsed = _parse_json(raw_text)
    except (ValueError, json.JSONDecodeError):
        retry_msg = [HumanMessage(content="Return only the valid JSON object for these meeting notes without markdown:\n\n" + raw_text[:6000])]
        retry_res = groq_manager.execute(
            lambda: llm.invoke(retry_msg),
            estimated_tokens=estimate_messages_tokens(retry_msg, expected_completion_tokens=max_completion_tokens),
            priority=priority,
            progress_cb=progress_cb,
            cancel_check=cancel_check,
        )
        try:
            parsed = _parse_json(content_to_text(retry_res["response"].content))
        except (ValueError, json.JSONDecodeError) as exc:
            raise ServiceError("Groq responded, but the summary was not valid JSON. Try again.", 502) from exc
    return parsed, res


def summarize_meeting(
    meeting_id: str,
    user_id: str,
    *,
    job_id: str | None = None,
    progress_cb: Callable[[dict], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Summarize meeting transcript using token-aware strategy, checkpointing, and Groq rate limiting."""
    t_start = time.perf_counter()

    def _emit(payload: dict[str, Any]) -> None:
        if progress_cb:
            try:
                progress_cb(payload)
            except Exception:
                pass

    _emit({"stage": "preparing_transcript", "progress": 5, "message": "Preparing meeting transcript"})
    meeting = _load_meeting(meeting_id, user_id)
    transcript = meeting["transcript_text"].strip()
    transcript_hash = hashlib.sha256(transcript.encode("utf-8")).hexdigest()
    workspace_id = str(meeting["workspace_id"]) if meeting.get("workspace_id") else None
    word_count = len(transcript.split())

    map_model = settings.groq_summary_map_model or settings.groq_model
    reduce_model = settings.groq_summary_reduce_model or settings.groq_model

    _emit({"stage": "counting_tokens", "progress": 10, "wordCount": word_count, "message": "Counting transcript tokens & selecting strategy"})
    total_tokens = estimate_tokens(transcript)
    budget = groq_manager.internal_tpm_budget

    # Adaptive strategy selection based on TPM budget & token count
    forced = settings.summary_strategy
    single_shot_cutoff = int(budget * 0.72) - 550  # Leave headroom for system prompt & completion JSON
    if forced == "single_shot" and total_tokens <= single_shot_cutoff:
        strategy = "single_shot"
    elif forced in ("map_reduce", "hierarchical_reduce"):
        strategy = forced
    elif total_tokens <= single_shot_cutoff:
        strategy = "single_shot"
    else:
        strategy = "map_reduce"

    total_prompt_tokens = 0
    total_completion_tokens = 0
    total_reasoning_tokens = 0
    total_retries = 0
    api_requests = 0

    if strategy == "single_shot":
        _emit({
            "stage": "generating_final_summary",
            "progress": 35,
            "strategy": "single_shot",
            "model": reduce_model,
            "totalChunks": 1,
            "completedChunks": 0,
            "cachedChunks": 0,
            "wordCount": word_count,
            "message": "Generating structured meeting summary",
        })
        reduce_llm = build_llm(temperature=0.2, json_mode=True, model=reduce_model)
        parsed, call_res = _invoke_json_step(
            llm=reduce_llm,
            system_prompt=SUMMARY_SYSTEM,
            human_prompt=SUMMARY_HUMAN.format(
                title=meeting["title"],
                meeting_date=iso_date(meeting["meeting_date"]),
                participants=meeting["participants"] or NOT_SPECIFIED,
                source=transcript,
            ),
            max_completion_tokens=settings.summary_reduce_max_output_tokens,
            priority=2,
            progress_cb=_emit,
            cancel_check=cancel_check,
        )
        u = call_res["usage"]
        total_prompt_tokens += u["prompt_tokens"]
        total_completion_tokens += u["completion_tokens"]
        total_reasoning_tokens += u["reasoning_tokens"]
        total_retries += call_res["retries"]
        api_requests += 1
        truncated = False
        chunk_stats = {"totalChunks": 1, "completedChunks": 1, "cachedChunks": 0, "failedChunks": 0}
    else:
        _emit({"stage": "creating_chunks", "progress": 14, "strategy": strategy, "wordCount": word_count, "message": "Splitting transcript on speaker/segment boundaries"})
        segments = _load_segments(meeting_id)
        # Ensure individual chunks never exceed 60% of safe TPM budget
        max_safe_chunk_toks = max(450, min(settings.summary_chunk_tokens, int(budget * 0.55) - 450))
        chunks = chunk_transcript(
            transcript,
            segments=segments,
            chunk_tokens=max_safe_chunk_toks,
            overlap_tokens=settings.summary_chunk_overlap_tokens,
        )
        cfg_hash = _config_hash(map_model, reduce_model, max_safe_chunk_toks, settings.summary_chunk_overlap_tokens)

        _emit({"stage": "checking_cached_results", "progress": 18, "totalChunks": len(chunks), "message": "Checking PostgreSQL chunk checkpoints"})
        cached_map = _load_cached_checkpoints(meeting_id, workspace_id, transcript_hash, cfg_hash)

        map_results: dict[int, dict[str, Any]] = {}
        pending_chunks: list[dict[str, Any]] = []
        cached_count = 0
        for ch in chunks:
            hit = cached_map.get(ch["chunkHash"])
            if hit and isinstance(hit.get("result_json"), dict) and hit["result_json"].get("summary"):
                map_results[ch["chunkIndex"]] = hit["result_json"]
                cached_count += 1
                groq_manager.record_cache_hit()
            else:
                pending_chunks.append(ch)

        completed_count = cached_count
        total_chunks = len(chunks)
        _emit({
            "stage": "summarizing_excerpts",
            "progress": 20 + int((completed_count / max(1, total_chunks)) * 50),
            "strategy": strategy,
            "model": map_model,
            "totalChunks": total_chunks,
            "completedChunks": completed_count,
            "cachedChunks": cached_count,
            "activeChunks": min(len(pending_chunks), max(1, groq_manager._current_concurrency)),
            "failedChunks": 0,
            "message": f"Resumed {cached_count} cached excerpt(s); summarizing {len(pending_chunks)} remaining",
        })

        map_llm = build_llm(temperature=0.1, json_mode=True, model=map_model)

        def _process_chunk(ch: dict[str, Any]) -> tuple[int, dict[str, Any], dict[str, Any]]:
            if cancel_check and cancel_check():
                raise ServiceError("Summarization cancelled by user.", 499, code="cancelled")
            parsed_ch, call_res = _invoke_json_step(
                llm=map_llm,
                system_prompt=MAP_SYSTEM,
                human_prompt=MAP_HUMAN.format(
                    title=meeting["title"],
                    meeting_date=iso_date(meeting["meeting_date"]),
                    chunk_id=ch["chunkId"],
                    time_range=ch["timeRange"],
                    speakers=", ".join(ch["speakers"]) if ch["speakers"] else (meeting["participants"] or NOT_SPECIFIED),
                    chunk_text=ch["text"],
                ),
                max_completion_tokens=settings.summary_map_max_output_tokens,
                priority=3,
                progress_cb=lambda ev: _emit({
                    **ev,
                    "strategy": strategy,
                    "model": map_model,
                    "totalChunks": total_chunks,
                    "completedChunks": completed_count,
                    "cachedChunks": cached_count,
                }),
                cancel_check=cancel_check,
            )
            u = call_res["usage"]
            _save_chunk_checkpoint(
                workspace_id=workspace_id,
                meeting_id=meeting_id,
                job_id=job_id,
                chunk=ch,
                transcript_hash=transcript_hash,
                model_name=map_model,
                cfg_hash=cfg_hash,
                status="completed",
                result_json=parsed_ch,
                input_tokens=u["prompt_tokens"],
                output_tokens=u["completion_tokens"],
                reasoning_tokens=u["reasoning_tokens"],
                retry_count=call_res["retries"],
                duration_ms=call_res["latencyMs"],
            )
            return ch["chunkIndex"], parsed_ch, call_res

        if pending_chunks:
            max_workers = min(len(pending_chunks), max(1, settings.groq_max_concurrency))
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                futures = {pool.submit(_process_chunk, ch): ch for ch in pending_chunks}
                for fut in as_completed(futures):
                    ch = futures[fut]
                    try:
                        c_idx, parsed_ch, call_res = fut.result()
                    except QuotaExhaustedError:
                        raise
                    except ServiceError as exc:
                        _save_chunk_checkpoint(
                            workspace_id=workspace_id,
                            meeting_id=meeting_id,
                            job_id=job_id,
                            chunk=ch,
                            transcript_hash=transcript_hash,
                            model_name=map_model,
                            cfg_hash=cfg_hash,
                            status="failed",
                            result_json={},
                            error_message=str(exc),
                        )
                        raise

                    map_results[c_idx] = parsed_ch
                    completed_count += 1
                    u = call_res["usage"]
                    total_prompt_tokens += u["prompt_tokens"]
                    total_completion_tokens += u["completion_tokens"]
                    total_reasoning_tokens += u["reasoning_tokens"]
                    total_retries += call_res["retries"]
                    api_requests += 1

                    elapsed = time.perf_counter() - t_start
                    newly_done = completed_count - cached_count
                    remaining = max(0, len(pending_chunks) - newly_done)
                    eta = round((elapsed / newly_done) * remaining, 1) if newly_done > 0 else None
                    _emit({
                        "stage": "summarizing_excerpts",
                        "progress": 20 + int((completed_count / max(1, total_chunks)) * 52),
                        "strategy": strategy,
                        "model": map_model,
                        "totalChunks": total_chunks,
                        "completedChunks": completed_count,
                        "cachedChunks": cached_count,
                        "activeChunks": min(remaining, max_workers),
                        "failedChunks": 0,
                        "elapsedSeconds": round(elapsed, 1),
                        "etaSeconds": eta,
                        "message": f"Summarized {completed_count}/{total_chunks} excerpts",
                    })

        ordered_maps = [map_results[i] for i in range(total_chunks) if i in map_results]
        source_json_str = json.dumps(ordered_maps, ensure_ascii=False)

        # Hierarchical intermediate reduction if combined Map results exceed safe Reduce TPM headroom
        if estimate_tokens(source_json_str) > int(budget * 0.60) and len(ordered_maps) > 3:
            strategy = "hierarchical_reduce"
            _emit({
                "stage": "consolidating_topics",
                "progress": 76,
                "strategy": strategy,
                "model": reduce_model,
                "totalChunks": total_chunks,
                "completedChunks": completed_count,
                "cachedChunks": cached_count,
                "message": "Consolidating intermediate topics and decisions",
            })
            reduce_batch_llm = build_llm(temperature=0.15, json_mode=True, model=map_model)
            reduced_groups: list[dict[str, Any]] = []
            batch_size = max(2, min(3, len(ordered_maps) // 2))
            for i in range(0, len(ordered_maps), batch_size):
                grp = ordered_maps[i : i + batch_size]
                grp_parsed, grp_res = _invoke_json_step(
                    llm=reduce_batch_llm,
                    system_prompt=REDUCE_BATCH_SYSTEM,
                    human_prompt=REDUCE_BATCH_HUMAN.format(count=len(grp), chunks_json=json.dumps(grp, ensure_ascii=False)),
                    max_completion_tokens=settings.summary_map_max_output_tokens + 200,
                    priority=3,
                    progress_cb=_emit,
                    cancel_check=cancel_check,
                )
                reduced_groups.append(grp_parsed)
                u = grp_res["usage"]
                total_prompt_tokens += u["prompt_tokens"]
                total_completion_tokens += u["completion_tokens"]
                total_reasoning_tokens += u["reasoning_tokens"]
                total_retries += grp_res["retries"]
                api_requests += 1
            source_json_str = json.dumps(reduced_groups, ensure_ascii=False)

        _emit({
            "stage": "generating_final_summary",
            "progress": 84,
            "strategy": strategy,
            "model": reduce_model,
            "totalChunks": total_chunks,
            "completedChunks": completed_count,
            "cachedChunks": cached_count,
            "message": "Generating final structured meeting summary",
        })
        reduce_llm = build_llm(temperature=0.2, json_mode=True, model=reduce_model)
        parsed, red_res = _invoke_json_step(
            llm=reduce_llm,
            system_prompt=SUMMARY_SYSTEM,
            human_prompt=SUMMARY_HUMAN.format(
                title=meeting["title"],
                meeting_date=iso_date(meeting["meeting_date"]),
                participants=meeting["participants"] or NOT_SPECIFIED,
                source=source_json_str,
            ),
            max_completion_tokens=settings.summary_reduce_max_output_tokens,
            priority=2,
            progress_cb=_emit,
            cancel_check=cancel_check,
        )
        u = red_res["usage"]
        total_prompt_tokens += u["prompt_tokens"]
        total_completion_tokens += u["completion_tokens"]
        total_reasoning_tokens += u["reasoning_tokens"]
        total_retries += red_res["retries"]
        api_requests += 1
        truncated = False
        chunk_stats = {
            "totalChunks": total_chunks,
            "completedChunks": completed_count,
            "cachedChunks": cached_count,
            "failedChunks": 0,
        }

    _emit({"stage": "validating_output", "progress": 94, "message": "Validating structured decisions and action items"})
    total_duration_ms = round((time.perf_counter() - t_start) * 1000.0, 2)

    return {
        "shortSummary": str(parsed.get("short_summary") or NOT_SPECIFIED).strip()[:4000],
        "detailedSummary": str(parsed.get("detailed_summary") or NOT_SPECIFIED).strip()[:12000],
        "executiveSummary": str(parsed.get("short_summary") or NOT_SPECIFIED).strip()[:4000],
        "discussionPoints": _string_list(parsed.get("discussion_points")),
        "decisions": _string_list(parsed.get("decisions")),
        "problems": _string_list(parsed.get("problems")),
        "futurePlans": _string_list(parsed.get("future_plans")),
        "keyTakeaways": _string_list(parsed.get("key_takeaways")),
        "topics": _string_list(parsed.get("topics")),
        "openQuestions": _string_list(parsed.get("open_questions")),
        "commitments": _string_list(parsed.get("commitments")),
        "followUps": _string_list(parsed.get("follow_ups")),
        "truncated": truncated,
        "actionItems": _clean_items(parsed.get("action_items"), transcript, meeting["meeting_date"]),
        "metrics": {
            "strategy": strategy,
            "mapModel": map_model,
            "reduceModel": reduce_model,
            "wordCount": word_count,
            "estimatedTranscriptTokens": total_tokens,
            "apiRequests": api_requests,
            "inputTokens": total_prompt_tokens,
            "outputTokens": total_completion_tokens,
            "reasoningTokens": total_reasoning_tokens,
            "retries": total_retries,
            "durationMs": total_duration_ms,
            **chunk_stats,
        },
    }
