import re

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from app.db import fetch_all, fetch_one, parse_uuid
from app.errors import ServiceError
from app.prompts.assistant import ASSISTANT_SYSTEM
from app.agents.tools import ToolContext, build_tools
from app.rag.store import search_meetings
from app.services.groq_manager import estimate_messages_tokens, groq_manager
from app.services.llm_service import build_llm
from app.services.text_utils import content_to_text, iso_date

MEETING_QUESTION = re.compile(
    r"\b(meeting|meetings|task|tasks|action|decision|decisions|pending|backlog|doing|review|assigned|summary|summarize|discussed|discuss|deadline|report|who|speaker|what did|topic|risk|blocker|transcript)\b",
    re.IGNORECASE,
)
FOLLOW_UP = re.compile(r"\b(them|those|that|same|previous|last|latest|recent|still|it)\b", re.IGNORECASE)


def _catalog(user_id: str, workspace_id: str | None = None, meeting_id: str | None = None):
    user_uuid = parse_uuid(user_id, "User")
    if workspace_id:
        ws_uuid = parse_uuid(workspace_id, "Workspace")
        rows = fetch_all(
            """
            SELECT m.id, m.title, m.meeting_date, m.processing_status
            FROM meetings m
            WHERE m.workspace_id = %s
              AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s)
            ORDER BY m.meeting_date DESC, m.created_at DESC
            LIMIT 10
            """,
            (ws_uuid, user_uuid),
        )
    else:
        rows = fetch_all(
            """
            SELECT m.id, m.title, m.meeting_date, m.processing_status
            FROM meetings m
            WHERE m.user_id = %s
               OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s)
            ORDER BY m.meeting_date DESC, m.created_at DESC
            LIMIT 10
            """,
            (user_uuid, user_uuid),
        )
    if not rows:
        return "This workspace has no saved meetings yet.", []
    lines = []
    for row in rows:
        marker = " [SELECTED]" if meeting_id and str(row["id"]) == str(meeting_id) else ""
        lines.append(
            f"- {row['title']}{marker} | {iso_date(row['meeting_date'])} | status: {row.get('processing_status') or 'draft'} | id: {row['id']}"
        )
    return "\n".join(lines), rows


def _focused_summary_block(
    context: ToolContext,
    meeting_rows: list[dict],
    question: str,
    meeting_id: str | None,
) -> str:
    """Preload grounded summary/decisions for a selected or latest meeting to minimize round-trips."""
    target_id = meeting_id
    if not target_id and meeting_rows and re.search(r"\b(last|latest|recent)\b", question, re.IGNORECASE):
        target_id = str(meeting_rows[0]["id"])
    if not target_id:
        return ""

    scope_sql = (
        "m.workspace_id = %s AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s)"
        if context.workspace_id
        else "(m.user_id = %s OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s))"
    )
    scope_params = (
        (context.workspace_id, context.user_id)
        if context.workspace_id
        else (context.user_id, context.user_id)
    )
    row = fetch_one(
        f"""
        SELECT m.id, m.title, m.meeting_date, s.short_summary, s.detailed_summary,
               s.decisions, s.topics, s.problems, s.open_questions, s.commitments
        FROM meetings m
        LEFT JOIN summaries s ON s.meeting_id = m.id AND s.is_current = TRUE
        WHERE m.id = %s AND {scope_sql}
        """,
        (parse_uuid(target_id, "Meeting"), *scope_params),
    )
    if not row:
        return ""
    if row.get("short_summary"):
        context.add_source(row["id"], row["title"], row["meeting_date"], row["short_summary"])
        task_rows = fetch_all(
            """
            SELECT task_description, assigned_to, deadline, priority, status, approval_status
            FROM action_items
            WHERE meeting_id = %s AND approval_status <> 'rejected'
            ORDER BY created_at
            LIMIT 15
            """,
            (row["id"],),
        )
        task_lines = "; ".join(
            f"{t['task_description']} ({t['assigned_to']}, {t['deadline']}, {t['status']}/{t['approval_status']})"
            for t in task_rows
        ) or "None"
        return (
            f"Focused Meeting: {row['title']} ({iso_date(row['meeting_date'])}) [id: {row['id']}]\n"
            f"Summary: {row['short_summary']}\n"
            f"Details: {str(row.get('detailed_summary') or '')[:600]}\n"
            f"Topics: {(row.get('topics') or [])[:12]}\n"
            f"Decisions: {row.get('decisions') or []}\n"
            f"Risks/Blockers: {row.get('problems') or []}\n"
            f"Commitments: {row.get('commitments') or []}\n"
            f"Open questions: {row.get('open_questions') or []}\n"
            f"Action items: {task_lines}"
        )
    return f"Focused Meeting: {row['title']} ({iso_date(row['meeting_date'])}) [id: {row['id']}] (No generated summary saved yet; transcript tools are available)."


def _retrieved_context(user_id, query, context: ToolContext, workspace_id=None, meeting_id=None):
    try:
        matches = search_meetings(
            user_id,
            query,
            k=3,
            workspace_id=workspace_id,
            meeting_id=meeting_id,
        )
    except ServiceError as exc:
        return f"Semantic search note: {exc}"
    if not matches:
        return "No transcript excerpts matched directly; use the meeting tools to inspect summaries, segments, or tasks."
    blocks = []
    for match in matches:
        context.add_source(match["meetingId"], match["title"], match["meetingDate"], match["excerpt"])
        blocks.append(f"{match['title']} ({match['meetingDate']}):\n{match['excerpt'][:420]}")
    return "\n\n".join(blocks)


def _tasks_snapshot(context: ToolContext, question: str) -> str:
    """Preload compact open action items when user asks about tasks/pending items to avoid extra tool round-trips."""
    if not re.search(r"\b(task|tasks|action|pending|backlog|doing|review|todo|assigned|deadline)\b", question, re.IGNORECASE):
        return ""
    scope_sql = (
        "m.workspace_id = %s AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s)"
        if context.workspace_id
        else "(m.user_id = %s OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = m.workspace_id AND wm.user_id = %s))"
    )
    scope_params = [context.workspace_id, context.user_id] if context.workspace_id else [context.user_id, context.user_id]
    extra = ""
    if context.meeting_id:
        extra = " AND m.id = %s"
        scope_params.append(context.meeting_id)
    rows = fetch_all(
        f"""
        SELECT a.task_description, a.assigned_to, a.deadline, a.priority, a.status, a.approval_status,
               m.id AS meeting_id, m.title, m.meeting_date
        FROM action_items a
        JOIN meetings m ON m.id = a.meeting_id
        WHERE {scope_sql}{extra}
          AND LOWER(a.status) IN ('backlog', 'doing', 'review', 'pending', 'in progress')
          AND a.approval_status <> 'rejected'
        ORDER BY CASE WHEN a.approval_status = 'approved' THEN 0 ELSE 1 END,
                 a.deadline_date NULLS LAST,
                 a.created_at DESC
        LIMIT 20
        """,
        tuple(scope_params),
    )
    if not rows:
        return "Open action items in scope: None."
    for r in rows:
        context.add_source(r["meeting_id"], r["title"], r["meeting_date"], r["task_description"])
    lines = [
        f"- {r['task_description']} | Owner: {r['assigned_to']} | Due: {r['deadline']} | {r['status']} ({r['approval_status']}) | Meeting: {r['title']}"
        for r in rows
    ]
    return "Open action items in scope:\n" + "\n".join(lines)


def answer_question(user_id, message, history, workspace_id=None, meeting_id=None):
    """Grounded workspace-aware assistant with ChromaDB + PostgreSQL hybrid retrieval and tools."""
    user_uuid = parse_uuid(user_id, "User")
    ws_uuid = parse_uuid(workspace_id, "Workspace") if workspace_id else None
    mtg_uuid = parse_uuid(meeting_id, "Meeting") if meeting_id else None

    text = str(message or "").strip()
    if not text:
        raise ServiceError("Enter a message.", 400)

    tool_context = ToolContext(user_uuid, workspace_id=ws_uuid, meeting_id=mtg_uuid)
    tools = build_tools(tool_context)
    tool_map = {item.name: item for item in tools}
    llm = build_llm(temperature=0.25).bind_tools(tools)

    catalog_text, catalog_rows = _catalog(user_uuid, workspace_id=ws_uuid, meeting_id=mtg_uuid)

    use_retrieval = bool(
        mtg_uuid
        or MEETING_QUESTION.search(text)
        or (history and FOLLOW_UP.search(text))
    )
    retrieval_query = text
    if history and FOLLOW_UP.search(text):
        previous = " ".join(item.get("content", "") for item in history[-2:])
        retrieval_query = f"{previous}\n{text}"[:1000]

    focused_block = _focused_summary_block(tool_context, catalog_rows, text, mtg_uuid)
    tasks_block = _tasks_snapshot(tool_context, text)
    retrieved = (
        _retrieved_context(user_uuid, retrieval_query, tool_context, workspace_id=ws_uuid, meeting_id=mtg_uuid)
        if use_retrieval
        else "Retrieval was not needed for this general message."
    )
    combined_context = "\n\n".join(part for part in (focused_block, tasks_block, retrieved) if part)

    def safe(value):
        return str(value).replace("{", "(").replace("}", ")")

    messages = [SystemMessage(content=ASSISTANT_SYSTEM.format(
        catalog=safe(catalog_text),
        context=safe(combined_context),
    ))]
    for item in history[-8:]:
        content = str(item.get("content") or "")[:4000]
        if item.get("role") == "user":
            messages.append(HumanMessage(content=content))
        elif item.get("role") == "assistant":
            messages.append(AIMessage(content=content))
    messages.append(HumanMessage(content=text[:2000]))

    answer = ""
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
            HumanMessage(content="Answer now using only the focused context and function results already in this conversation."),
        ]
        final_res = groq_manager.execute(
            lambda: build_llm(temperature=0.2).invoke(final_msgs),
            estimated_tokens=estimate_messages_tokens(final_msgs, expected_completion_tokens=600),
            priority=1,
        )
        answer = content_to_text(final_res["response"].content)

    if not answer and not catalog_rows:
        answer = "You do not have any saved meetings in this workspace yet. Upload or record a meeting to ask questions about it."

    if not answer:
        raise ServiceError("The assistant did not return an answer. Check the Groq configuration and try again.", 502)

    return {"answer": answer, "sources": tool_context.sources}
