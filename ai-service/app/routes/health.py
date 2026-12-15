from fastapi import APIRouter

from app.config import settings

router = APIRouter()


def _available(module_name):
    try:
        __import__(module_name)
        return True
    except Exception:
        return False


@router.get("/health")
def health():
    return {
        "status": "ok",
        "groqConfigured": bool(settings.groq_api_key),
        "groqModel": settings.groq_model,
        "embeddingModel": settings.embedding_model,
        "whisperModel": settings.whisper_model,
        "databaseConfigured": bool(settings.database_url),
        "dependencies": {
            "transformers": _available("transformers"),
            "langchain": _available("langchain_core"),
            "langchainGroq": _available("langchain_groq"),
            "langchainHuggingFace": _available("langchain_huggingface"),
            "sentenceTransformers": _available("sentence_transformers"),
            "chromadb": _available("chromadb"),
        },
    }
