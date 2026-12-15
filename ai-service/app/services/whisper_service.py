import os
import shutil
import subprocess
from pathlib import Path

from app.config import settings
from app.errors import ServiceError

_pipeline = None


def _require_ffmpeg():
    if shutil.which("ffmpeg") is None:
        raise ServiceError(
            "FFmpeg is not installed or not on PATH. Install FFmpeg, reopen the terminal, and try the transcription again.",
            503,
        )


def _extract_wav(source, destination):
    command = [
        "ffmpeg", "-y", "-i", str(source),
        "-vn", "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
        str(destination),
    ]
    completed = subprocess.run(command, capture_output=True, text=True)
    if completed.returncode != 0 or not os.path.exists(destination):
        raise ServiceError(
            "Could not read this recording. Check that it is a valid MP3, WAV, or MP4 file.",
            422,
        )


def get_pipeline():
    """Load Hugging Face Whisper once, on the first transcription request."""
    global _pipeline
    if _pipeline is not None:
        return _pipeline
    try:
        from transformers import pipeline
    except ImportError as exc:
        raise ServiceError(
            "Whisper is not installed. In the ai-service folder run: pip install -r requirements.txt",
            503,
        ) from exc

    # device -1 keeps the coursework setup on CPU. The model is pretrained; MeetMind does not train it.
    _pipeline = pipeline(
        "automatic-speech-recognition",
        model=settings.whisper_model,
        device=-1,
    )
    return _pipeline


def transcribe_file(source_path):
    """Multimodal step: speech in an audio or video file becomes text before any summary is written."""
    _require_ffmpeg()
    source = Path(source_path)
    temp_dir = Path(settings.temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    wav_path = None
    prepared = source

    if source.suffix.lower() == ".mp4":
        wav_path = temp_dir / f"{source.stem}-audio.wav"
        _extract_wav(source, wav_path)
        prepared = wav_path

    try:
        pipe = get_pipeline()
        try:
            result = pipe(str(prepared), return_timestamps=False, chunk_length_s=30, stride_length_s=5)
        except TypeError:
            result = pipe(str(prepared))
        if isinstance(result, str):
            return result.strip()
        if isinstance(result, dict):
            return str(result.get("text") or "").strip()
        return ""
    finally:
        if wav_path and wav_path.exists():
            wav_path.unlink(missing_ok=True)
