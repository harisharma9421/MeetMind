import re

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from app.db import fetch_all, parse_uuid
from app.errors import ServiceError
from app.prompts.assistant import ASSISTANT_SYSTEM
from app.agents.tools import ToolContext, build_tools
from app.rag.store import search_meetings
from app.services.groq_manager import estimate_messages_tokens, groq_manager
from app.services.llm_service import build_llm
from app.services.text_utils import content_to_text, iso_date

MEETING_QUESTION = re.compile(
    r"\b(meeting|meetings|task|tasks|action|decision|decisions|pending|assigned|summary|discussed|discuss|deadline|report|who|what did)\b",
    re.IGNORECASE,
)
FOLLOW_UP = re.compile(r"\b(them|those|that|same|previous|last|still|it)\b", re.IGNORECASE)


def _catalog(user_id):
    rows = fetch_all(
        """
        SELECT id, title, meeting_date
        FROM meetings
        WHERE user_id = %s
        ORDER BY meeting_date DESC, created_at DESC
        LIMIT 15
        """,
        (parse_uuid(user_id, "User"),),
    )
    if not rows:
        return "This user has no saved meetings."
    return "\n".join(
        f"- {row['title']} | {iso_date(row['meeting_date'])} | id: {row['id']}"
        for row in rows
    )


def _retrieved_context(user_id, query, context):
    try:
        matches = search_meetings(user_id, query, k=4)
    except ServiceError as exc:
        return f"Semantic search was unavailable: {exc}"
    if not matches:
        return "No transcript excerpts were retrieved."
    blocks = []
    for match in matches:
        context.add_source(match["meetingId"], match["title"], match["meetingDate"], match["excerpt"])
        blocks.append(f"{match['title']} ({match['meetingDate']}):\n{match['excerpt']}")
    return "\n\n".join(blocks)


def answer_question(user_id, message, history):
    """One assistant with a short tool list, conversation memory, and retrieval.

    Function calls are executed only after the arguments are checked. Every database
    read is filtered by the user id received from the authenticated Node API.
    """
    user_uuid = parse_uuid(user_id, "User")
    text = str(message or "").strip()
    if not text:
        raise ServiceError("Enter a message.", 400)

    tool_context = ToolContext(user_uuid)
    tools = build_tools(tool_context)
    tool_map = {item.name: item for item in tools}
    llm = build_llm(temperature=0.3).bind_tools(tools)

    use_retrieval = bool(MEETING_QUESTION.search(text) or (history and FOLLOW_UP.search(text)))
    retrieval_query = text
    if history and FOLLOW_UP.search(text):
        previous = " ".join(item.get("content", "") for item in history[-2:])
        retrieval_query = f"{previous}\n{text}"[:1000]

    retrieved = _retrieved_context(user_uuid, retrieval_query, tool_context) if use_retrieval else "Retrieval was not needed for this message."

    def safe(value):
        return str(value).replace("{", "(").replace("}", ")")

    messages = [SystemMessage(content=ASSISTANT_SYSTEM.format(
        catalog=safe(_catalog(user_uuid)),
        context=safe(retrieved),
    ))]
    # Basic memory: the previous turns in this conversation, not a separate long-term memory system.
    for item in history[-8:]:
        content = str(item.get("content") or "")[:4000]
        if item.get("role") == "user":
            messages.append(HumanMessage(content=content))
        elif item.get("role") == "assistant":
            messages.append(AIMessage(content=content))
    messages.append(HumanMessage(content=text[:2000]))

    tool_was_used = False
    for _ in range(4):
        est = estimate_messages_tokens(messages, expected_completion_tokens=600)
        call_res = groq_manager.execute(
            lambda: llm.invoke(messages),
            estimated_tokens=est,
            priority=1,
        )
        response = call_res["response"]
        calls = getattr(response, "tool_calls", None) or []
        if not calls:
            answer = content_to_text(response.content)
            break
        tool_was_used = True
        messages.append(response)
        for call in calls:
            name = call.get("name")
            args = call.get("args") if isinstance(call.get("args"), dict) else {}
            selected = tool_map.get(name)
            if not selected:
                result = "That function is not available."
            else:
                try:
                    result = selected.invoke(args)
                except Exception as exc:
                    result = f"The function could not be completed: {exc}"
            messages.append(ToolMessage(content=str(result)[:8000], tool_call_id=call.get("id") or name))
    else:
        final_msgs = messages + [
            HumanMessage(content="Answer now using only the function results already in this conversation."),
        ]
        final_res = groq_manager.execute(
            lambda: build_llm(temperature=0.2).invoke(final_msgs),
            estimated_tokens=estimate_messages_tokens(final_msgs, expected_completion_tokens=600),
            priority=1,
        )
        answer = content_to_text(final_res["response"].content)

    if not tool_was_used and use_retrieval and "No transcript excerpts" in retrieved:
        answer = "I could not find that in your saved meetings."

    if not answer:
        raise ServiceError("The assistant did not return an answer. Check the Groq configuration and try again.", 502)

    return {"answer": answer, "sources": tool_context.sources}
