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


def _opt_int_env(name: str, default: int | None = None) -> int | None:
    raw = os.getenv(name)
    if raw is None or not raw.strip() or raw.strip().lower() == "auto":
        return default
    return int(raw.strip())


def _opt_float_env(name: str, default: float | None = None) -> float | None:
    raw = os.getenv(name)
    if raw is None or not raw.strip() or raw.strip().lower() == "auto":
        return default
    return float(raw.strip())


class Settings:
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    groq_summary_map_model = os.getenv("GROQ_SUMMARY_MAP_MODEL", "").strip() or None
    groq_summary_reduce_model = os.getenv("GROQ_SUMMARY_REDUCE_MODEL", "").strip() or os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    groq_fallback_model = os.getenv("GROQ_FALLBACK_MODEL", "").strip() or None
    groq_tpm_limit = int(os.getenv("GROQ_TPM_LIMIT", "8000"))
    groq_rpm_limit = int(os.getenv("GROQ_RPM_LIMIT", "30"))
    groq_token_safety_ratio = float(os.getenv("GROQ_TOKEN_SAFETY_RATIO", "0.85"))
    groq_max_concurrency = int(os.getenv("GROQ_MAX_CONCURRENCY", "1"))
    groq_adaptive_concurrency = _bool_env("GROQ_ADAPTIVE_CONCURRENCY", True)
    groq_max_retries = int(os.getenv("GROQ_MAX_RETRIES", "5"))
    groq_retry_base_delay_seconds = float(os.getenv("GROQ_RETRY_BASE_DELAY_SECONDS", "2.0"))
    groq_retry_max_delay_seconds = float(os.getenv("GROQ_RETRY_MAX_DELAY_SECONDS", "60.0"))
    summary_strategy = os.getenv("SUMMARY_STRATEGY", "auto").strip().lower() or "auto"
    summary_chunk_tokens = int(os.getenv("SUMMARY_CHUNK_TOKENS", "1400"))
    summary_chunk_overlap_tokens = int(os.getenv("SUMMARY_CHUNK_OVERLAP_TOKENS", "75"))
    summary_map_max_output_tokens = int(os.getenv("SUMMARY_MAP_MAX_OUTPUT_TOKENS", "420"))
    summary_reduce_max_output_tokens = int(os.getenv("SUMMARY_REDUCE_MAX_OUTPUT_TOKENS", "1400"))
    summary_cache_enabled = _bool_env("SUMMARY_CACHE_ENABLED", True)
    summary_checkpoint_enabled = _bool_env("SUMMARY_CHECKPOINT_ENABLED", True)
    summary_resume_enabled = _bool_env("SUMMARY_RESUME_ENABLED", True)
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
    diarization_mode = (os.getenv("DIARIZATION_MODE", "auto").strip().lower() or "auto")
    diarization_model = os.getenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-3.1").strip() or "pyannote/speaker-diarization-3.1"
    diarization_embedding_model = os.getenv("DIARIZATION_EMBEDDING_MODEL", "onnx-community/wespeaker-voxceleb-resnet34-LM").strip()
    diarization_expected_speakers = _opt_int_env("DIARIZATION_EXPECTED_SPEAKERS", None)
    diarization_min_speakers = _opt_int_env("DIARIZATION_MIN_SPEAKERS", None)
    diarization_max_speakers = _opt_int_env("DIARIZATION_MAX_SPEAKERS", None)
    diarization_silhouette_threshold = float(os.getenv("DIARIZATION_SILHOUETTE_THRESHOLD", "0.22"))
    diarization_merge_cosine_threshold = _opt_float_env("DIARIZATION_CLUSTERING_THRESHOLD", None) or float(os.getenv("DIARIZATION_MERGE_COSINE_THRESHOLD", "0.68"))
    diarization_mfcc_silhouette_threshold = float(os.getenv("DIARIZATION_MFCC_SILHOUETTE_THRESHOLD", "0.26"))
    diarization_mfcc_merge_cosine_threshold = float(os.getenv("DIARIZATION_MFCC_MERGE_COSINE_THRESHOLD", "0.93"))
    diarization_min_turn_seconds = float(os.getenv("DIARIZATION_MIN_TURN_SECONDS", "1.0"))
    diarization_min_speaker_seconds = float(os.getenv("DIARIZATION_MIN_SPEAKER_SECONDS", "2.25"))
    chroma_dir = os.getenv("CHROMA_DIR", str(ROOT / "chroma_data"))
    temp_dir = os.getenv("TEMP_DIR", str(Path(tempfile.gettempdir()) / "meetmind_ai_temp"))


settings = Settings()
