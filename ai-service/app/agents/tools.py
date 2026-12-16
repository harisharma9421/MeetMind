import re

from app.db import fetch_all, fetch_one, parse_uuid
from app.errors import ServiceError
from app.rag.store import search_meetings
from app.services.text_utils import iso_date

NAME_PATTERN = re.compile(r"[A-Za-z][A-Za-z .'-]{0,79}")


class ToolContext:
    """Collects the meetings a tool actually used, so the UI can show its sources."""

    def __init__(self, user_id, workspace_id=None, meeting_id=None):
        self.user_id = user_id
        self.workspace_id = workspace_id
        self.meeting_id = meeting_id
        self.sources = []

    def add_source(self, meeting_id, title, meeting_date, excerpt):
        meeting_key = str(meeting_id or "")
        if not meeting_key or any(item["meetingId"] == meeting_key for item in self.sources):
            return
        self.sources.append({
            "meetingId": meeting_key,
            "title": title or "Untitled meeting",
            "meetingDate": iso_date(meeting_date) if not isinstance(meeting_date, str) else meeting_date,
            "excerpt": str(excerpt or "").strip()[:180],
        })


def _scope_clause(context: ToolContext, alias: str = "m") -> tuple[str, tuple]:
    if context.workspace_id:
        return (
            f"{alias}.workspace_id = %s AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = {alias}.workspace_id AND wm.user_id = %s)",
            (context.workspace_id, context.user_id),
        )
    return (
        f"({alias}.user_id = %s OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = {alias}.workspace_id AND wm.user_id = %s))",
        (context.user_id, context.user_id),
    )


def _format_task(row):
    approval = row.get("approval_status") or "approved"
    return (
        f"- {row['task_description']} | Assigned to: {row['assigned_to']} | "
        f"Deadline: {row['deadline']} | Priority: {row['priority']} | Status: {row['status']} ({approval}) | "
        f"Meeting: {row['title']} ({iso_date(row['meeting_date'])}) | id: {row['meeting_id']}"
    )


def build_tools(context: ToolContext):
    from langchain_core.tools import tool

    @tool
    def get_meeting_summary(meeting_id: str) -> str:
        """Get the saved summary, decisions, risks, commitments, topics, and action items for one meeting. meeting_id must be a UUID from the meeting index."""
        try:
            meeting_uuid = parse_uuid(meeting_id, "Meeting")
        except ServiceError:
            return "That is not a valid meeting id. Copy an id from the meeting index."

        scope_sql, scope_params = _scope_clause(context, "m")
        meeting = fetch_one(
            f"""
            SELECT m.id, m.title, m.meeting_date,
                   s.short_summary, s.executive_summary, s.detailed_summary,
                   s.decisions, s.discussion_points, s.problems, s.future_plans,
                   s.key_takeaways, s.topics, s.open_questions, s.commitments, s.follow_ups
            FROM meetings m
            LEFT JOIN summaries s ON s.meeting_id = m.id AND s.is_current = TRUE
            WHERE m.id = %s AND {scope_sql}
            """,
            (meeting_uuid, *scope_params),
        )
        if not meeting:
            return "No meeting with that id is accessible in this workspace."
        if not meeting.get("short_summary"):
            return f"{meeting['title']} ({iso_date(meeting['meeting_date'])}) does not have a generated summary yet. Try get_meeting_transcript_excerpts to inspect its raw transcript."

        tasks = fetch_all(
            """
            SELECT task_description, assigned_to, deadline, priority, status, approval_status
            FROM action_items
            WHERE meeting_id = %s AND approval_status <> 'rejected'
            ORDER BY created_at
            LIMIT 40
            """,
            (meeting_uuid,),
        )
        context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], meeting["short_summary"])
        task_lines = [
            f"- {t['task_description']} | Owner: {t['assigned_to']} | Deadline: {t['deadline']} | Priority: {t['priority']} | Status: {t['status']} ({t['approval_status']})"
            for t in tasks
        ] or ["- No action items saved."]
        return "\n".join([
            f"Title: {meeting['title']}",
            f"Date: {iso_date(meeting['meeting_date'])}",
            f"Short summary: {meeting['short_summary']}",
            f"Detailed summary: {meeting['detailed_summary']}",
            f"Topics: {meeting['topics'] or []}",
            f"Decisions: {meeting['decisions'] or []}",
            f"Discussion points: {meeting['discussion_points'] or []}",
            f"Risks/Blockers: {meeting['problems'] or []}",
            f"Open questions: {meeting['open_questions'] or []}",
            f"Commitments: {meeting['commitments'] or []}",
            f"Follow-ups: {meeting['follow_ups'] or []}",
            f"Key takeaways: {meeting['key_takeaways'] or []}",
            "Action items:",
            *task_lines,
        ])

    @tool
    def get_meeting_transcript_excerpts(meeting_id: str, keyword: str = "") -> str:
        """Read timestamped speaker transcript segments from one meeting, optionally filtered by a keyword or topic."""
        try:
            meeting_uuid = parse_uuid(meeting_id, "Meeting")
        except ServiceError:
            return "That is not a valid meeting id."

        scope_sql, scope_params = _scope_clause(context, "m")
        meeting = fetch_one(
            f"SELECT m.id, m.title, m.meeting_date FROM meetings m WHERE m.id = %s AND {scope_sql}",
            (meeting_uuid, *scope_params),
        )
        if not meeting:
            return "No meeting with that id is accessible in this workspace."

        kw = str(keyword or "").strip()
        if kw:
            rows = fetch_all(
                """
                SELECT ts.start_ms, COALESCE(s.display_name, s.speaker_key, '') AS speaker, ts.text
                FROM transcript_segments ts
                LEFT JOIN speakers s ON s.id = ts.speaker_id
                WHERE ts.meeting_id = %s AND LOWER(ts.text) LIKE %s
                ORDER BY ts.start_ms ASC
                LIMIT 25
                """,
                (meeting_uuid, f"%{kw.lower()}%"),
            )
        else:
            rows = []

        if not rows:
            rows = fetch_all(
                """
                SELECT ts.start_ms, COALESCE(s.display_name, s.speaker_key, '') AS speaker, ts.text
                FROM transcript_segments ts
                LEFT JOIN speakers s ON s.id = ts.speaker_id
                WHERE ts.meeting_id = %s
                ORDER BY ts.start_ms ASC
                LIMIT 25
                """,
                (meeting_uuid,),
            )

        if not rows:
            tr = fetch_one("SELECT transcript_text FROM transcripts WHERE meeting_id = %s", (meeting_uuid,))
            txt = str((tr or {}).get("transcript_text") or "").strip()
            if not txt:
                return f"{meeting['title']} does not have a transcript yet."
            context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], txt[:180])
            return f"Meeting: {meeting['title']} ({iso_date(meeting['meeting_date'])})\n\n{txt[:4500]}"

        lines = []
        for r in rows:
            sec = max(0, int((r.get("start_ms") or 0) // 1000))
            stamp = f"{sec // 60:02d}:{sec % 60:02d}"
            spk = f"{r['speaker']}: " if r.get("speaker") else ""
            lines.append(f"[{stamp}] {spk}{str(r['text'] or '').strip()}")
        context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], lines[0])
        return f"Meeting: {meeting['title']} ({iso_date(meeting['meeting_date'])})\n" + "\n".join(lines)

    @tool
    def search_previous_meetings(query: str) -> str:
        """Search saved transcripts and summaries across authorized workspace meetings."""
        text = str(query or "").strip()
        if len(text) < 2 or len(text) > 500:
            return "The search query must be between 2 and 500 characters."
        try:
            matches = search_meetings(
                context.user_id,
                text,
                k=5,
                workspace_id=context.workspace_id,
                meeting_id=context.meeting_id,
            )
        except ServiceError as exc:
            return str(exc)
        if not matches:
            return "No indexed transcript excerpts matched this question."
        lines = []
        for match in matches:
            context.add_source(match["meetingId"], match["title"], match["meetingDate"], match["excerpt"])
            lines.append(
                f"Meeting: {match['title']} | Date: {match['meetingDate']} | id: {match['meetingId']}\n"
                f"Excerpt: {match['excerpt']}"
            )
        return "\n\n".join(lines)

    @tool
    def get_pending_tasks() -> str:
        """List open/pending action items (Backlog, Doing, Review, or Pending/In Progress) in this workspace."""
        scope_sql, scope_params = _scope_clause(context, "m")
        extra_meeting = ""
        params = [*scope_params]
        if context.meeting_id:
            extra_meeting = " AND m.id = %s"
            params.append(context.meeting_id)

        rows = fetch_all(
            f"""
            SELECT a.task_description, a.assigned_to, a.deadline, a.priority, a.status, a.approval_status,
                   m.id AS meeting_id, m.title, m.meeting_date
            FROM action_items a
            JOIN meetings m ON m.id = a.meeting_id
            WHERE {scope_sql}{extra_meeting}
              AND LOWER(a.status) IN ('backlog', 'doing', 'review', 'pending', 'in progress')
              AND a.approval_status <> 'rejected'
            ORDER BY CASE WHEN a.approval_status = 'approved' THEN 0 ELSE 1 END,
                     a.deadline_date NULLS LAST,
                     a.created_at DESC
            LIMIT 30
            """,
            tuple(params),
        )
        if not rows:
            return "No pending or open action items were found in this scope."
        for row in rows:
            context.add_source(row["meeting_id"], row["title"], row["meeting_date"], row["task_description"])
        return "\n".join(_format_task(row) for row in rows)

    @tool
    def get_tasks_by_assignee(name: str) -> str:
        """List action items assigned to one person. Use the person's name exactly; do not guess it."""
        person = str(name or "").strip()
        if "%" in person or "_" in person or not NAME_PATTERN.fullmatch(person):
            return "The assignee name is not valid. Ask the user for a name and do not guess."
        scope_sql, scope_params = _scope_clause(context, "m")
        rows = fetch_all(
            f"""
            SELECT a.task_description, a.assigned_to, a.deadline, a.priority, a.status, a.approval_status,
                   m.id AS meeting_id, m.title, m.meeting_date
            FROM action_items a
            JOIN meetings m ON m.id = a.meeting_id
            WHERE {scope_sql} AND lower(a.assigned_to) = lower(%s) AND a.approval_status <> 'rejected'
            ORDER BY a.created_at DESC
            LIMIT 30
            """,
            (*scope_params, person),
        )
        if not rows:
            return f"No saved action items are assigned to {person}."
        for row in rows:
            context.add_source(row["meeting_id"], row["title"], row["meeting_date"], row["task_description"])
        return "\n".join(_format_task(row) for row in rows)

    @tool
    def generate_followup_report(meeting_id: str) -> str:
        """Collect stored summary, decisions, and open tasks for one meeting so a follow-up report can be written without adding facts."""
        try:
            meeting_uuid = parse_uuid(meeting_id, "Meeting")
        except ServiceError:
            return "That is not a valid meeting id."
        scope_sql, scope_params = _scope_clause(context, "m")
        meeting = fetch_one(
            f"""
            SELECT m.id, m.title, m.meeting_date, s.short_summary, s.decisions, s.future_plans, s.key_takeaways
            FROM meetings m
            LEFT JOIN summaries s ON s.meeting_id = m.id AND s.is_current = TRUE
            WHERE m.id = %s AND {scope_sql}
            """,
            (meeting_uuid, *scope_params),
        )
        if not meeting:
            return "No meeting with that id belongs to this workspace."
        if not meeting.get("short_summary"):
            return "This meeting has no saved summary yet. Ask the user to generate one or inspect transcript excerpts. Do not write a report from outside knowledge."
        tasks = fetch_all(
            """
            SELECT task_description, assigned_to, deadline, priority, status, approval_status
            FROM action_items
            WHERE meeting_id = %s AND LOWER(status) NOT IN ('done', 'completed') AND approval_status <> 'rejected'
            ORDER BY created_at
            """,
            (meeting_uuid,),
        )
        context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], meeting["short_summary"])
        task_lines = [
            f"- {task['task_description']} | {task['assigned_to']} | {task['deadline']} | {task['status']} ({task['approval_status']})"
            for task in tasks
        ] or ["- No open action items."]
        return "\n".join([
            "Write the follow-up report using only these stored facts.",
            f"Title: {meeting['title']}",
            f"Date: {iso_date(meeting['meeting_date'])}",
            f"Summary: {meeting['short_summary']}",
            f"Decisions: {meeting['decisions'] or []}",
            f"Future plans: {meeting['future_plans'] or []}",
            f"Takeaways: {meeting['key_takeaways'] or []}",
            "Open tasks:",
            *task_lines,
        ])

    return [
        get_meeting_summary,
        get_meeting_transcript_excerpts,
        search_previous_meetings,
        get_pending_tasks,
        get_tasks_by_assignee,
        generate_followup_report,
    ]
