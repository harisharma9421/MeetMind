"""Retrieval-augmented generation storage.

Pipeline used by MeetMind:
1. The transcript is saved in PostgreSQL by the Node API.
2. This module splits that transcript into overlapping chunks.
3. A local Hugging Face sentence-transformer turns each chunk into a vector.
4. ChromaDB stores the vectors with the meeting id, user id, title, and date.
5. A question is embedded and compared with those vectors.
6. The closest chunks are returned to the assistant.
7. Groq writes an answer from those chunks rather than from general knowledge.
"""

import hashlib
from app.config import settings
from app.db import fetch_one, parse_uuid
from app.errors import ServiceError
from app.services.text_utils import iso_date

_vectorstore = None
_vectorstore_model_key = None


def collection_name_for_model(model_name: str) -> str:
    default_model = "sentence-transformers/all-MiniLM-L6-v2"
    cleaned = (model_name or default_model).strip()
    if cleaned == default_model:
        return "meetmind_transcripts_hf"
    digest = hashlib.sha1(cleaned.encode("utf-8")).hexdigest()[:10]
    return f"meetmind_transcripts_{digest}"


def _vectorstore_client():
    global _vectorstore, _vectorstore_model_key
    model_name = (settings.embedding_model or "sentence-transformers/all-MiniLM-L6-v2").strip()
    if _vectorstore is not None and _vectorstore_model_key == model_name:
        return _vectorstore
    try:
        from langchain_chroma import Chroma
        from langchain_huggingface import HuggingFaceEmbeddings
        from langchain_text_splitters import RecursiveCharacterTextSplitter
    except ImportError as exc:
        raise ServiceError(
            "ChromaDB or Hugging Face embedding packages are missing. Install ai-service/requirements.txt.",
            503,
        ) from exc

    embeddings = HuggingFaceEmbeddings(
        model_name=model_name,
        model_kwargs={"device": "cpu"},
        encode_kwargs={"normalize_embeddings": True},
    )
    _vectorstore = Chroma(
        collection_name=collection_name_for_model(model_name),
        embedding_function=embeddings,
        persist_directory=settings.chroma_dir,
    )
    _vectorstore_model_key = model_name
    _vectorstore._splitter = RecursiveCharacterTextSplitter(
        chunk_size=800,
        chunk_overlap=120,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    return _vectorstore


def index_meeting(meeting_id, user_id):
    meeting_uuid = parse_uuid(meeting_id, "Meeting")
    user_uuid = parse_uuid(user_id, "User")
    row = fetch_one(
        """
        SELECT m.id, m.title, m.meeting_date, t.transcript_text
        FROM meetings m
        JOIN transcripts t ON t.meeting_id = m.id
        WHERE m.id = %s AND m.user_id = %s
        """,
        (meeting_uuid, user_uuid),
    )
    if not row:
        raise ServiceError("Meeting transcript not found for this user.", 404)

    transcript = (row.get("transcript_text") or "").strip()
    if not transcript:
        raise ServiceError("There is no transcript text to index.", 400)

    store = _vectorstore_client()
    # Replace any older chunks so an edited transcript does not leave stale search results.
    try:
        store.delete(where={"meeting_id": meeting_uuid, "user_id": user_uuid})
    except Exception:
        pass

    chunks = store._splitter.split_text(transcript)
    if not chunks:
        raise ServiceError("The transcript could not be split into searchable chunks.", 400)

    metadatas = [
        {
            "meeting_id": meeting_uuid,
            "user_id": user_uuid,
            "title": row["title"][:200],
            "meeting_date": iso_date(row["meeting_date"]),
            "chunk_index": index,
        }
        for index in range(len(chunks))
    ]
    ids = [f"{meeting_uuid}-{index}" for index in range(len(chunks))]
    store.add_texts(chunks, metadatas=metadatas, ids=ids)
    return {"chunks": len(chunks)}


def delete_meeting(meeting_id, user_id):
    meeting_uuid = parse_uuid(meeting_id, "Meeting")
    user_uuid = parse_uuid(user_id, "User")
    try:
        store = _vectorstore_client()
        store.delete(where={"meeting_id": meeting_uuid, "user_id": user_uuid})
    except ServiceError:
        raise
    except Exception:
        # Deleting a meeting should still succeed when the vector store has nothing for it.
        return
    return


def search_meetings(user_id, query, k=4):
    """Similarity search is limited to the signed-in user's chunks."""
    user_uuid = parse_uuid(user_id, "User")
    text = str(query or "").strip()
    if not text:
        raise ServiceError("Enter a search query.", 400)
    store = _vectorstore_client()
    try:
        documents = store.similarity_search(text[:1000], k=k, filter={"user_id": user_uuid})
    except Exception as exc:
        raise ServiceError(f"Semantic search failed: {exc}", 502) from exc

    results = []
    for document in documents:
        metadata = document.metadata or {}
        if str(metadata.get("user_id")) != user_uuid:
            continue
        results.append({
            "meetingId": str(metadata.get("meeting_id") or ""),
            "title": metadata.get("title") or "Untitled meeting",
            "meetingDate": metadata.get("meeting_date") or "",
            "excerpt": (document.page_content or "").strip()[:800],
        })
    return results
