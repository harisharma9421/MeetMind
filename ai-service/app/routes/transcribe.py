import asyncio
import json
import threading
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse

from app.config import settings
from app.errors import ServiceError
from app.security import verify_internal
from app.services.audio_decoder import SUPPORTED_MEDIA_EXTENSIONS, decode_audio_with_metadata
from app.services.diarization_service import align_speakers_with_segments, diarize_audio
from app.services.whisper_service import ALLOWED_WHISPER_MODELS, transcribe_audio_detailed

router = APIRouter()


def _save_upload_temp(contents: bytes, filename: str) -> Path:
    suffix = Path(filename or "").suffix.lower()
    if suffix not in SUPPORTED_MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media format '{suffix or 'unknown'}'. Supported: {', '.join(sorted(SUPPORTED_MEDIA_EXTENSIONS))}.",
        )
    if not contents:
        raise HTTPException(status_code=400, detail="The uploaded recording is empty.")

    temp_dir = Path(settings.temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    destination = temp_dir / f"{uuid.uuid4()}{suffix}"
    destination.write_bytes(contents)
    return destination


def _validate_model_param(model: str | None) -> str | None:
    cleaned = model.strip() if model else None
    if cleaned and cleaned not in ALLOWED_WHISPER_MODELS and not Path(cleaned).exists():
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported Whisper model '{cleaned}'. Allowed: {', '.join(sorted(ALLOWED_WHISPER_MODELS))}.",
        )
    return cleaned


@router.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    model: str | None = Form(default=None),
    language: str | None = Form(default=None),
    quality_mode: str | None = Form(default=None),
    engine: str | None = Form(default=None),
    diarize: bool = Form(default=False),
    speaker_mode: str | None = Form(default="auto"),
    expected_speakers: int | None = Form(default=None),
    min_speakers: int | None = Form(default=None),
    max_speakers: int | None = Form(default=None),
    word_timestamps: bool | None = Form(default=None),
    task: str | None = Form(default="transcribe"),
    _: None = Depends(verify_internal),
):
    selected_model = _validate_model_param(model)
    contents = await file.read()
    destination = _save_upload_temp(contents, file.filename or "")

    try:
        result = await asyncio.to_thread(
            transcribe_audio_detailed,
            str(destination),
            model_name=selected_model,
            language=language.strip() if language else None,
            word_timestamps=word_timestamps,
            quality_mode=quality_mode,
            engine=engine,
            task=task,
            include_samples=bool(diarize),
        )

        transcript_text = result["transcript"]
        if not transcript_text:
            raise HTTPException(status_code=422, detail="Whisper did not detect speech in this recording.")

        samples = result.pop("decodedSamples", None)
        segments = result["segments"]
        diarization_meta = {
            "available": False,
            "engine": None,
            "reason": "Diarization separated from initial transcription." if not diarize else "Pending.",
            "turns": [],
            "speakerCount": 0,
        }

        if diarize and samples is not None:
            diarization_meta = await asyncio.to_thread(
                diarize_audio,
                samples,
                result["sampleRate"],
                expected_speakers,
                speaker_mode,
                min_speakers,
                max_speakers,
            )
            if diarization_meta["available"] and diarization_meta["turns"]:
                segments = align_speakers_with_segments(segments, diarization_meta["turns"])
                transcript_text = "\n".join(
                    f"{seg['speakerLabel']}: {seg['text']}" if seg.get("speakerLabel") else seg["text"]
                    for seg in segments
                )
            else:
                segments = align_speakers_with_segments(segments, [])

        return {
            **result,
            "transcript": transcript_text,
            "segments": segments,
            "diarization": {
                "available": diarization_meta["available"],
                "engine": diarization_meta["engine"],
                "reason": diarization_meta["reason"],
                "speakerCount": diarization_meta["speakerCount"],
                "turns": diarization_meta["turns"],
            },
        }
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        destination.unlink(missing_ok=True)


@router.post("/transcribe/stream")
async def transcribe_stream(
    request: Request,
    file: UploadFile = File(...),
    model: str | None = Form(default=None),
    language: str | None = Form(default=None),
    quality_mode: str | None = Form(default="balanced"),
    engine: str | None = Form(default=None),
    word_timestamps: bool | None = Form(default=None),
    task: str | None = Form(default="transcribe"),
    _: None = Depends(verify_internal),
):
    """Stream NDJSON decoding, model-load, and segment-by-segment Whisper progress."""
    selected_model = _validate_model_param(model)
    contents = await file.read()
    destination = _save_upload_temp(contents, file.filename or "")

    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict | None] = asyncio.Queue()
    cancel_event = threading.Event()

    def _emit_progress(evt: dict) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, {"type": "progress", **evt})

    def _worker() -> None:
        try:
            result = transcribe_audio_detailed(
                str(destination),
                model_name=selected_model,
                language=language.strip() if language else None,
                word_timestamps=word_timestamps,
                quality_mode=quality_mode,
                engine=engine,
                task=task,
                progress_cb=_emit_progress,
                cancel_check=cancel_event.is_set,
                include_samples=False,
            )
            if result.get("cancelled"):
                loop.call_soon_threadsafe(queue.put_nowait, {"type": "cancelled"})
                return
            if not str(result.get("transcript") or "").strip():
                loop.call_soon_threadsafe(
                    queue.put_nowait,
                    {"type": "error", "statusCode": 422, "detail": "Whisper did not detect speech in this recording."},
                )
                return
            loop.call_soon_threadsafe(queue.put_nowait, {"type": "result", "data": result})
        except ServiceError as exc:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"type": "error", "statusCode": exc.status_code, "detail": str(exc)},
            )
        except Exception as exc:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"type": "error", "statusCode": 500, "detail": f"Transcription failed: {exc}"},
            )
        finally:
            destination.unlink(missing_ok=True)
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=_worker, daemon=True, name="whisper-stream-worker").start()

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


@router.post("/diarize")
async def diarize_only(
    file: UploadFile = File(...),
    speaker_mode: str | None = Form(default="auto"),
    expected_speakers: int | None = Form(default=None),
    min_speakers: int | None = Form(default=None),
    max_speakers: int | None = Form(default=None),
    _: None = Depends(verify_internal),
):
    contents = await file.read()
    destination = _save_upload_temp(contents, file.filename or "")
    try:
        decoded = await asyncio.to_thread(decode_audio_with_metadata, str(destination))
        diarization = await asyncio.to_thread(
            diarize_audio,
            decoded.samples,
            decoded.sample_rate,
            expected_speakers,
            speaker_mode,
            min_speakers,
            max_speakers,
        )
        return {
            "durationSeconds": round(decoded.duration_seconds, 3),
            "decoder": decoded.decoder,
            **diarization,
        }
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        destination.unlink(missing_ok=True)
