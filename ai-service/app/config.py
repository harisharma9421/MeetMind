import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


class Settings:
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    embedding_model = os.getenv(
        "HUGGINGFACE_EMBEDDING_MODEL",
        "sentence-transformers/all-MiniLM-L6-v2",
    ).strip()
    database_url = os.getenv("DATABASE_URL", "").strip()
    internal_api_key = os.getenv("INTERNAL_API_KEY", "").strip()
    whisper_model = os.getenv("WHISPER_MODEL", "openai/whisper-base").strip()
    chroma_dir = os.getenv("CHROMA_DIR", str(ROOT / "chroma_data"))
    temp_dir = os.getenv("TEMP_DIR", str(ROOT / "temp"))


settings = Settings()
