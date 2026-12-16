import asyncio
import json
import threading

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.errors import QuotaExhaustedError, ServiceError
from app.security import verify_internal
from app.services.llm_service import summarize_meeting

router = APIRouter()


class SummarizeRequest(BaseModel):
    meetingId: str
    userId: str
    jobId: str | None = None


@router.post("/summarize")
def summarize(body: SummarizeRequest, _: None = Depends(verify_internal)):
    try:
        return summarize_meeting(body.meetingId, body.userId, job_id=body.jobId)
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/summarize/stream")
async def summarize_stream(request: Request, body: SummarizeRequest, _: None = Depends(verify_internal)):
    """Stream NDJSON chunk, rate-limit retry, and final summary telemetry cleanly."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict | None] = asyncio.Queue()
    cancel_event = threading.Event()

    def _emit_progress(evt: dict) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, {"type": "progress", **evt})

    def _worker() -> None:
        try:
            data = summarize_meeting(
                body.meetingId,
                body.userId,
                job_id=body.jobId,
                progress_cb=_emit_progress,
                cancel_check=cancel_event.is_set,
            )
            if cancel_event.is_set():
                loop.call_soon_threadsafe(queue.put_nowait, {"type": "cancelled"})
                return
            loop.call_soon_threadsafe(queue.put_nowait, {"type": "result", "data": data})
        except QuotaExhaustedError as exc:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"type": "paused", "statusCode": 429, "detail": str(exc)},
            )
        except ServiceError as exc:
            if exc.code == "cancelled":
                loop.call_soon_threadsafe(queue.put_nowait, {"type": "cancelled"})
            else:
                loop.call_soon_threadsafe(
                    queue.put_nowait,
                    {"type": "error", "statusCode": exc.status_code, "detail": str(exc)},
                )
        except Exception as exc:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"type": "error", "statusCode": 500, "detail": f"Summarization failed: {exc}"},
            )
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=_worker, daemon=True, name="summarize-stream-worker").start()

    async def event_generator():
        try:
            while True:
                if await request.is_disconnected():
                    cancel_event.set()
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield json.dumps({"type": "heartbeat"}) + "\n"
                    continue
                if item is None:
                    break
                yield json.dumps(item) + "\n"
        finally:
            cancel_event.set()

    return StreamingResponse(event_generator(), media_type="application/x-ndjson")
