import asyncio
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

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


@router.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    model: str | None = Form(default=None),
    language: str | None = Form(default=None),
    diarize: bool = Form(default=True),
    expected_speakers: int | None = Form(default=None),
    word_timestamps: bool = Form(default=False),
    _: None = Depends(verify_internal),
):
    if model and model.strip() not in ALLOWED_WHISPER_MODELS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported Whisper model '{model}'. Allowed: {', '.join(sorted(ALLOWED_WHISPER_MODELS))}.",
        )

    contents = await file.read()
    destination = _save_upload_temp(contents, file.filename or "")

    try:
        result = await asyncio.to_thread(
            transcribe_audio_detailed,
            str(destination),
            model_name=model.strip() if model else None,
            language=language.strip() if language else None,
            word_timestamps=word_timestamps,
        )

        transcript_text = result["transcript"]
        if not transcript_text:
            raise HTTPException(status_code=422, detail="Whisper did not detect speech in this recording.")

        samples = result.pop("decodedSamples")
        segments = result["segments"]
        diarization_meta = {
            "available": False,
            "engine": None,
            "reason": "Diarization not requested.",
            "turns": [],
            "speakerCount": 0,
        }

        if diarize:
            diarization_meta = await asyncio.to_thread(
                diarize_audio,
                samples,
                result["sampleRate"],
                expected_speakers,
            )
            if diarization_meta["available"] and diarization_meta["turns"]:
                segments = align_speakers_with_segments(segments, diarization_meta["turns"])
                # Format readable speaker-prefixed transcript when speakers were identified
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


@router.post("/diarize")
async def diarize_only(
    file: UploadFile = File(...),
    expected_speakers: int | None = Form(default=None),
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
