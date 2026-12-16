import os
import tempfile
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


def _bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class Settings:
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    embedding_model = os.getenv(
        "HUGGINGFACE_EMBEDDING_MODEL",
        "sentence-transformers/all-MiniLM-L6-v2",
    ).strip()
    database_url = _clean_pg_dsn(os.getenv("DATABASE_URL", ""))
    internal_api_key = os.getenv("INTERNAL_API_KEY", "").strip()

    # Transcription Engine & Quality Configuration
    transcription_engine = os.getenv("TRANSCRIPTION_ENGINE", "faster_whisper").strip().lower()
    whisper_model = os.getenv("WHISPER_MODEL", "base").strip()
    whisper_device = os.getenv("WHISPER_DEVICE", "auto").strip().lower()
    whisper_compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "auto").strip().lower()
    whisper_cpu_threads = int(os.getenv("WHISPER_CPU_THREADS", "4"))
    whisper_num_workers = int(os.getenv("WHISPER_NUM_WORKERS", "1"))
    whisper_beam_size = int(os.getenv("WHISPER_BEAM_SIZE", "1"))
    whisper_vad_enabled = _bool_env("WHISPER_VAD_ENABLED", True)
    whisper_vad_threshold = float(os.getenv("WHISPER_VAD_THRESHOLD", "0.5"))
    whisper_vad_min_speech_ms = int(os.getenv("WHISPER_VAD_MIN_SPEECH_MS", "250"))
    whisper_vad_min_silence_ms = int(os.getenv("WHISPER_VAD_MIN_SILENCE_MS", "500"))
    whisper_vad_speech_pad_ms = int(os.getenv("WHISPER_VAD_SPEECH_PAD_MS", "400"))
    whisper_word_timestamps = _bool_env("WHISPER_WORD_TIMESTAMPS", False)
    whisper_preload_model = _bool_env("WHISPER_PRELOAD_MODEL", False)
    model_cache_dir = os.getenv("MODEL_CACHE_DIR", "").strip() or None

    max_upload_mb = int(os.getenv("MAX_UPLOAD_MB", "100"))
    max_raw_upload_mb = int(os.getenv("MAX_RAW_UPLOAD_MB", "1024"))
    max_audio_duration_seconds = int(os.getenv("MAX_AUDIO_DURATION_SECONDS", "7200"))
    hf_token = os.getenv("HF_TOKEN", "").strip()
    diarization_enabled = _bool_env("DIARIZATION_ENABLED", True)
    diarization_model = os.getenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-3.1").strip()
    diarization_silhouette_threshold = float(os.getenv("DIARIZATION_SILHOUETTE_THRESHOLD", "0.31"))
    diarization_merge_cosine_threshold = float(os.getenv("DIARIZATION_MERGE_COSINE_THRESHOLD", "0.93"))
    diarization_min_turn_seconds = float(os.getenv("DIARIZATION_MIN_TURN_SECONDS", "1.0"))
    diarization_min_speaker_seconds = float(os.getenv("DIARIZATION_MIN_SPEAKER_SECONDS", "2.25"))
    chroma_dir = os.getenv("CHROMA_DIR", str(ROOT / "chroma_data"))
    temp_dir = os.getenv("TEMP_DIR", str(Path(tempfile.gettempdir()) / "meetmind_ai_temp"))


settings = Settings()
