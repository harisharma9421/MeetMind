"""Retrieval-augmented generation storage with PostgreSQL hybrid fallback.

Pipeline used by MeetMind:
1. Transcripts and segments are saved in PostgreSQL by the Node API.
2. When ChromaDB is available, transcripts are split into overlapping chunks and embedded
   with sentence-transformers (`workspace_id` + `meeting_id` scoped).
3. At query time, strict PostgreSQL workspace membership determines authorized meeting IDs
   before returning either ChromaDB vector matches or PostgreSQL segment/summary matches.
"""

import hashlib
import re

from app.config import settings
from app.db import fetch_all, fetch_one, parse_uuid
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


def authorized_meeting_ids(
    user_id: str,
    workspace_id: str | None = None,
    meeting_id: str | None = None,
) -> set[str]:
    """Resolve strictly authorized meeting IDs for the signed-in user and active workspace."""
    user_uuid = parse_uuid(user_id, "User")
    params: list = []
    clauses: list[str] = []

    if workspace_id:
        ws_uuid = parse_uuid(workspace_id, "Workspace")
        clauses.append(
            "m.workspace_id = %s AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s)"
        )
        params.extend([ws_uuid, user_uuid])
    else:
        clauses.append(
            "(m.user_id = %s OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s))"
        )
        params.extend([user_uuid, user_uuid])

    if meeting_id:
        clauses.append("m.id = %s")
        params.append(parse_uuid(meeting_id, "Meeting"))

    rows = fetch_all(
        f"SELECT m.id::text AS id FROM meetings m WHERE {' AND '.join(clauses)}",
        tuple(params),
    )
    return {str(r["id"]) for r in rows}


def index_meeting(meeting_id, user_id):
    meeting_uuid = parse_uuid(meeting_id, "Meeting")
    user_uuid = parse_uuid(user_id, "User")
    row = fetch_one(
        """
        SELECT m.id, m.user_id, m.workspace_id, m.title, m.meeting_date, t.transcript_text
        FROM meetings m
        JOIN transcripts t ON t.meeting_id = m.id
        WHERE m.id = %s
          AND (m.user_id = %s OR EXISTS (
            SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s
          ))
        """,
        (meeting_uuid, user_uuid, user_uuid),
    )
    if not row:
        raise ServiceError("Meeting transcript not found for this user.", 404)

    transcript = (row.get("transcript_text") or "").strip()
    if not transcript:
        raise ServiceError("There is no transcript text to index.", 400)

    store = _vectorstore_client()
    # Replace any older chunks so an edited transcript does not leave stale search results.
    try:
        store.delete(where={"meeting_id": meeting_uuid})
    except Exception:
        pass

    chunks = store._splitter.split_text(transcript)
    if not chunks:
        raise ServiceError("The transcript could not be split into searchable chunks.", 400)

    workspace_uuid = str(row.get("workspace_id") or "")
    metadatas = [
        {
            "meeting_id": meeting_uuid,
            "user_id": str(row.get("user_id") or user_uuid),
            "workspace_id": workspace_uuid,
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
        allowed = authorized_meeting_ids(user_uuid, meeting_id=meeting_uuid)
        if not allowed:
            return
        store = _vectorstore_client()
        store.delete(where={"meeting_id": meeting_uuid})
    except ServiceError:
        raise
    except Exception:
        # Deleting a meeting should still succeed when the vector store has nothing for it.
        return
    return


def _sql_keyword_search(
    allowed_ids: list[str],
    query: str,
    k: int = 5,
) -> list[dict]:
    """PostgreSQL hybrid fallback over transcript segments, transcripts, and summaries."""
    if not allowed_ids:
        return []

    tokens = [
        tok for tok in re.findall(r"[A-Za-z0-9_-]{3,}", query.lower())
        if tok not in {"what", "when", "where", "which", "about", "there", "their", "would", "could", "should", "meeting", "meetings"}
    ][:6]

    results: list[dict] = []
    seen_snippets: set[tuple[str, str]] = set()

    if tokens:
        ilike_clauses = " OR ".join("LOWER(ts.text) LIKE %s" for _ in tokens)
        like_params = [f"%{t}%" for t in tokens]
        rows = fetch_all(
            f"""
            SELECT m.id::text AS meeting_id, m.title, m.meeting_date, ts.start_ms,
                   COALESCE(s.display_name, s.speaker_key, '') AS speaker,
                   ts.text
            FROM transcript_segments ts
            JOIN meetings m ON m.id = ts.meeting_id
            LEFT JOIN speakers s ON s.id = ts.speaker_id
            WHERE m.id = ANY(%s::uuid[]) AND ({ilike_clauses})
            ORDER BY ts.start_ms ASC
            LIMIT %s
            """,
            (allowed_ids, *like_params, k * 2),
        )
        for r in rows:
            sec = max(0, int((r.get("start_ms") or 0) // 1000))
            ts_label = f"{sec // 60:02d}:{sec % 60:02d}"
            spk = f"{r['speaker']}: " if r.get("speaker") else ""
            excerpt = f"[{ts_label}] {spk}{str(r['text'] or '').strip()}"
            key = (r["meeting_id"], excerpt[:120])
            if key in seen_snippets:
                continue
            seen_snippets.add(key)
            results.append({
                "meetingId": r["meeting_id"],
                "title": r["title"] or "Untitled meeting",
                "meetingDate": iso_date(r["meeting_date"]),
                "excerpt": excerpt[:800],
            })
            if len(results) >= k:
                return results

    # Fallback: latest transcripts/summaries of authorized meetings if keyword search had few hits
    rows = fetch_all(
        """
        SELECT m.id::text AS meeting_id, m.title, m.meeting_date,
               COALESCE(sm.short_summary, LEFT(t.transcript_text, 800)) AS snippet
        FROM meetings m
        LEFT JOIN summaries sm ON sm.meeting_id = m.id AND sm.is_current = TRUE
        LEFT JOIN transcripts t ON t.meeting_id = m.id
        WHERE m.id = ANY(%s::uuid[])
          AND COALESCE(sm.short_summary, t.transcript_text, '') <> ''
        ORDER BY m.meeting_date DESC, m.created_at DESC
        LIMIT %s
        """,
        (allowed_ids, k),
    )
    for r in rows:
        snippet = str(r.get("snippet") or "").strip()[:800]
        if not snippet:
            continue
        key = (r["meeting_id"], snippet[:120])
        if key in seen_snippets:
            continue
        seen_snippets.add(key)
        results.append({
            "meetingId": r["meeting_id"],
            "title": r["title"] or "Untitled meeting",
            "meetingDate": iso_date(r["meeting_date"]),
            "excerpt": snippet,
        })
        if len(results) >= k:
            break

    return results


def search_meetings(
    user_id,
    query,
    k=5,
    workspace_id=None,
    meeting_id=None,
):
    """Similarity search strictly scoped to meetings the signed-in user may access."""
    user_uuid = parse_uuid(user_id, "User")
    text = str(query or "").strip()
    if not text:
        raise ServiceError("Enter a search query.", 400)

    allowed = authorized_meeting_ids(user_uuid, workspace_id=workspace_id, meeting_id=meeting_id)
    if not allowed:
        return []

    results: list[dict] = []
    chroma_filter: dict = {}
    if meeting_id:
        chroma_filter = {"meeting_id": parse_uuid(meeting_id, "Meeting")}
    elif len(allowed) == 1:
        chroma_filter = {"meeting_id": next(iter(allowed))}
    elif workspace_id:
        chroma_filter = {"workspace_id": parse_uuid(workspace_id, "Workspace")}
    else:
        chroma_filter = {"user_id": user_uuid}

    try:
        store = _vectorstore_client()
        documents = store.similarity_search(text[:1000], k=max(k * 2, 6), filter=chroma_filter)
        for document in documents:
            metadata = document.metadata or {}
            m_id = str(metadata.get("meeting_id") or "")
            if m_id not in allowed:
                continue
            results.append({
                "meetingId": m_id,
                "title": metadata.get("title") or "Untitled meeting",
                "meetingDate": metadata.get("meeting_date") or "",
                "excerpt": (document.page_content or "").strip()[:800],
            })
            if len(results) >= k:
                break
    except Exception:
        # Degrade gracefully to PostgreSQL segment & summary retrieval if ChromaDB has not indexed yet
        results = []

    if len(results) < k:
        seen = {(r["meetingId"], r["excerpt"][:80]) for r in results}
        for sql_hit in _sql_keyword_search(list(allowed), text, k=k):
            sig = (sql_hit["meetingId"], sql_hit["excerpt"][:80])
            if sig not in seen:
                results.append(sql_hit)
                seen.add(sig)
            if len(results) >= k:
                break

    return results
