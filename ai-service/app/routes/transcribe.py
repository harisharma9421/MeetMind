import asyncio
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from app.config import settings
from app.errors import ServiceError
from app.security import verify_internal
from app.services.whisper_service import transcribe_file

router = APIRouter()


@router.post("/transcribe")
async def transcribe(file: UploadFile = File(...), _: None = Depends(verify_internal)):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".mp3", ".wav", ".mp4"}:
        raise HTTPException(status_code=400, detail="Only MP3, WAV, and MP4 files are supported.")

    temp_dir = Path(settings.temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    destination = temp_dir / f"{uuid.uuid4()}{suffix}"
    try:
        contents = await file.read()
        if not contents:
            raise HTTPException(status_code=400, detail="The uploaded recording is empty.")
        destination.write_bytes(contents)
        # Whisper is CPU-heavy, so it runs off the event loop.
        transcript = await asyncio.to_thread(transcribe_file, str(destination))
        if not transcript:
            raise HTTPException(status_code=422, detail="Whisper did not detect speech in this recording.")
        return {"transcript": transcript}
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        destination.unlink(missing_ok=True)
