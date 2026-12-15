import os
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


def _clean_pg_dsn(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if not url or "schema=" not in url:
        return url
    parsed = urlparse(url)
    params = [(k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True) if k != "schema"]
    return urlunparse(parsed._replace(query=urlencode(params)))


class Settings:
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    embedding_model = os.getenv(
        "HUGGINGFACE_EMBEDDING_MODEL",
        "sentence-transformers/all-MiniLM-L6-v2",
    ).strip()
    database_url = _clean_pg_dsn(os.getenv("DATABASE_URL", ""))
    internal_api_key = os.getenv("INTERNAL_API_KEY", "").strip()
    whisper_model = os.getenv("WHISPER_MODEL", "openai/whisper-base").strip()
    whisper_device = os.getenv("WHISPER_DEVICE", "auto").strip()
    whisper_chunk_length_s = int(os.getenv("WHISPER_CHUNK_LENGTH_S", "30"))
    whisper_stride_length_s = int(os.getenv("WHISPER_STRIDE_LENGTH_S", "5"))
    max_upload_mb = int(os.getenv("MAX_UPLOAD_MB", "100"))
    max_audio_duration_seconds = int(os.getenv("MAX_AUDIO_DURATION_SECONDS", "7200"))
    hf_token = os.getenv("HF_TOKEN", "").strip()
    diarization_enabled = os.getenv("DIARIZATION_ENABLED", "true").strip().lower() in {"1", "true", "yes"}
    diarization_model = os.getenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-3.1").strip()
    chroma_dir = os.getenv("CHROMA_DIR", str(ROOT / "chroma_data"))
    temp_dir = os.getenv("TEMP_DIR", str(ROOT / "temp"))


settings = Settings()
