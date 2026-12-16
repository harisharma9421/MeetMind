import importlib.util
from fastapi import APIRouter

from app.config import settings
from app.services.audio_decoder import decoder_capabilities
from app.services.diarization_service import diarization_status
from app.services.groq_manager import groq_manager
from app.services.whisper_service import whisper_runtime_status

router = APIRouter()


def _available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except Exception:
        return False


@router.get("/health")
def health():
    decoder = decoder_capabilities()
    whisper = whisper_runtime_status()
    diarization = diarization_status()

    return {
        "status": "ok",
        "groqConfigured": bool(settings.groq_api_key),
        "groqModel": settings.groq_model,
        "groqMetrics": groq_manager.snapshot(),
        "embeddingModel": settings.embedding_model,
        "whisperModel": settings.whisper_model,
        "whisper": whisper,
        "mediaDecoder": decoder,
        "diarization": diarization,
        "databaseConfigured": bool(settings.database_url),
        "dependencies": {
            "av": decoder["pyav"],
            "numpy": decoder["numpy"],
            "scipy": decoder["scipy"],
            "fasterWhisper": whisper.get("fasterWhisperAvailable", False),
            "ctranslate2": whisper.get("hardware", {}).get("ctranslate2Installed", False),
            "transformers": _available("transformers"),
            "torch": _available("torch"),
            "langchain": _available("langchain_core"),
            "langchainGroq": _available("langchain_groq"),
            "langchainHuggingFace": _available("langchain_huggingface"),
            "sentenceTransformers": _available("sentence_transformers"),
            "chromadb": _available("chromadb"),
            "datasets": _available("datasets"),
            "jiwer": _available("jiwer"),
            "rougeScore": _available("rouge_score"),
        },
    }
