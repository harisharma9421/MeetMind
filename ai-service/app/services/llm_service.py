import json
import re

from app.config import settings
from app.db import fetch_one, parse_uuid
from app.errors import ServiceError
from app.prompts.summarize import SUMMARY_HUMAN, SUMMARY_SYSTEM
from app.services.date_resolver import NOT_SPECIFIED, resolve_deadline
from app.services.text_utils import content_to_text, iso_date

GENERIC_OWNERS = {
    "the team", "team", "everyone", "someone", "somebody", "we", "they",
    "user", "users", "speaker", "unidentified", "person", "owner",
}
PRIORITY_WORDS = {
    "low": "Low",
    "medium": "Medium",
    "high": "High",
    "urgent": "Urgent",
}


def require_groq():
    if not settings.groq_api_key:
        raise ServiceError(
            "Groq API key is not configured. Add GROQ_API_KEY to ai-service/.env and restart the AI service. "
            "MeetMind will not replace a failed model call with a made-up summary.",
            503,
        )


def build_llm(temperature=0.2, json_mode=False):
    require_groq()
    try:
        from langchain_groq import ChatGroq
    except ImportError as exc:
        raise ServiceError(
            "LangChain's Groq package is missing. Install ai-service/requirements.txt.",
            503,
        ) from exc

    options = {
        "model": settings.groq_model,
        "groq_api_key": settings.groq_api_key,
        "temperature": temperature,
        "reasoning_format": "hidden",
    }
    if json_mode:
        options["model_kwargs"] = {"response_format": {"type": "json_object"}}
    return ChatGroq(**options)


def _parse_json(text):
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
        cleaned = re.sub(r"```$", "", cleaned).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("The model did not return JSON.")
    return json.loads(cleaned[start:end + 1])


def _load_meeting(meeting_id, user_id):
    meeting_uuid = parse_uuid(meeting_id, "Meeting")
    user_uuid = parse_uuid(user_id, "User")
    row = fetch_one(
        """
        SELECT m.id, m.title, m.meeting_date, t.transcript_text,
               COALESCE(
                 (SELECT string_agg(p.participant_name, ', ' ORDER BY p.participant_name)
                  FROM participants p WHERE p.meeting_id = m.id),
                 ''
               ) AS participants
        FROM meetings m
        LEFT JOIN transcripts t ON t.meeting_id = m.id
        WHERE m.id = %s AND m.user_id = %s
        """,
        (meeting_uuid, user_uuid),
    )
    if not row:
        raise ServiceError("Meeting not found for this user.", 404)
    if not (row.get("transcript_text") or "").strip():
        raise ServiceError("This meeting does not have a transcript yet.", 400)
    return row


def _string_list(value):
    if not isinstance(value, list):
        return []
    items = []
    for item in value:
        text = str(item or "").strip()
        if text and text.lower() != "not specified":
            items.append(text[:500])
    return items[:20]


def _grounded(phrase, transcript):
    if not phrase or phrase.strip().lower() == NOT_SPECIFIED.lower():
        return True
    return phrase.strip().lower() in transcript.lower()


def _clean_owner(value, transcript):
    owner = str(value or "").strip()
    if not owner or owner.lower() in GENERIC_OWNERS or owner.lower() == NOT_SPECIFIED.lower():
        return NOT_SPECIFIED
    if owner.lower() not in transcript.lower():
        return NOT_SPECIFIED
    return owner[:120]


def _clean_priority(value, transcript):
    word = str(value or "").strip().lower()
    label = PRIORITY_WORDS.get(word)
    if not label or word not in transcript.lower():
        return NOT_SPECIFIED
    return label


def _clean_items(raw_items, transcript, meeting_date):
    if not isinstance(raw_items, list):
        return []
    cleaned = []
    for raw in raw_items[:25]:
        if not isinstance(raw, dict):
            continue
        task = str(raw.get("task") or "").strip()
        if not task:
            continue
        deadline_phrase = str(raw.get("deadline") or "").strip() or NOT_SPECIFIED
        if not _grounded(deadline_phrase, transcript):
            deadline_phrase = NOT_SPECIFIED
        if deadline_phrase == NOT_SPECIFIED:
            deadline_label, deadline_date = NOT_SPECIFIED, None
        else:
            deadline_label, deadline_date = resolve_deadline(deadline_phrase, meeting_date)
        cleaned.append({
            "task": task[:1000],
            "assignedTo": _clean_owner(raw.get("assigned_to"), transcript),
            "deadline": deadline_label,
            "deadlineDate": deadline_date.isoformat() if deadline_date else None,
            "priority": _clean_priority(raw.get("priority"), transcript),
        })
    return cleaned


def _condense_long_transcript(llm, transcript):
    """A simple split-and-combine step for transcripts that are too long for one prompt."""
    if len(transcript) <= 14000:
        return transcript, False
    notes = []
    chunks = [transcript[index:index + 8000] for index in range(0, len(transcript), 8000)]
    for number, chunk in enumerate(chunks[:12], start=1):
        try:
            response = llm.invoke(
                "List only the facts, decisions, problems, plans, and assigned tasks in this transcript excerpt. "
                "Do not add anything that is not written here.\n\n"
                f"Excerpt {number}:\n{chunk}"
            )
        except Exception as exc:
            raise ServiceError(f"Groq failed while condensing transcript excerpt {number}: {exc}", 502) from exc
        notes.append(content_to_text(response.content))
    combined = "\n\n".join(note for note in notes if note)
    return combined or transcript[:14000], len(chunks) > 12


def summarize_meeting(meeting_id, user_id):
    """Generative step: a pretrained transformer writes structured notes from the transcript."""
    meeting = _load_meeting(meeting_id, user_id)
    transcript = meeting["transcript_text"].strip()
    if len(transcript) > 14000:
        # Plain-text chunk condensation must not enforce response_format=json_object.
        condense_llm = build_llm(temperature=0.1, json_mode=False)
        source, truncated = _condense_long_transcript(condense_llm, transcript)
    else:
        source, truncated = transcript, False

    llm = build_llm(temperature=0.2, json_mode=True)

    try:
        from langchain_core.prompts import ChatPromptTemplate
    except ImportError as exc:
        raise ServiceError("LangChain is not installed in the AI service.", 503) from exc

    prompt = ChatPromptTemplate.from_messages([
        ("system", SUMMARY_SYSTEM),
        ("human", SUMMARY_HUMAN),
    ])
    # The pipe sends the filled prompt to Groq-hosted inference. The model is not trained here.
    chain = prompt | llm
    try:
        response = chain.invoke({
            "title": meeting["title"],
            "meeting_date": iso_date(meeting["meeting_date"]),
            "participants": meeting["participants"] or NOT_SPECIFIED,
            "source": source,
        })
    except ServiceError:
        raise
    except Exception as exc:
        raise ServiceError(f"Groq summarization failed: {exc}", 502) from exc

    try:
        parsed = _parse_json(content_to_text(response.content))
    except (ValueError, json.JSONDecodeError):
        try:
            retry = llm.invoke(
                "Return only the JSON object for the meeting notes you just produced. "
                "Do not add markdown or new facts.\n\n"
                + content_to_text(response.content)
            )
        except Exception as exc:
            raise ServiceError(f"Groq summarization retry failed: {exc}", 502) from exc
        try:
            parsed = _parse_json(content_to_text(retry.content))
        except (ValueError, json.JSONDecodeError) as exc:
            raise ServiceError("Groq responded, but the summary was not valid JSON. Try again.", 502) from exc

    return {
        "shortSummary": str(parsed.get("short_summary") or NOT_SPECIFIED).strip()[:4000],
        "detailedSummary": str(parsed.get("detailed_summary") or NOT_SPECIFIED).strip()[:12000],
        "discussionPoints": _string_list(parsed.get("discussion_points")),
        "decisions": _string_list(parsed.get("decisions")),
        "problems": _string_list(parsed.get("problems")),
        "futurePlans": _string_list(parsed.get("future_plans")),
        "keyTakeaways": _string_list(parsed.get("key_takeaways")),
        "truncated": truncated,
        "actionItems": _clean_items(parsed.get("action_items"), transcript, meeting["meeting_date"]),
    }
