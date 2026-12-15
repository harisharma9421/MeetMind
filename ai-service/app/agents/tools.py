import re

from app.db import fetch_all, fetch_one, parse_uuid
from app.errors import ServiceError
from app.rag.store import search_meetings
from app.services.text_utils import iso_date

NAME_PATTERN = re.compile(r"[A-Za-z][A-Za-z .'-]{0,79}")


class ToolContext:
    """Collects the meetings a tool actually used, so the UI can show its sources."""

    def __init__(self, user_id):
        self.user_id = user_id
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


def _format_task(row):
    return (
        f"- {row['task_description']} | Assigned to: {row['assigned_to']} | "
        f"Deadline: {row['deadline']} | Priority: {row['priority']} | Status: {row['status']} | "
        f"Meeting: {row['title']} ({iso_date(row['meeting_date'])}) | id: {row['meeting_id']}"
    )


def build_tools(context: ToolContext):
    from langchain_core.tools import tool

    @tool
    def get_meeting_summary(meeting_id: str) -> str:
        """Get the saved summary, decisions, and action items for one meeting. meeting_id must be a UUID from the meeting index."""
        try:
            meeting_uuid = parse_uuid(meeting_id, "Meeting")
        except ServiceError:
            return "That is not a valid meeting id. Copy an id from the meeting index."

        meeting = fetch_one(
            """
            SELECT m.id, m.title, m.meeting_date, s.short_summary, s.detailed_summary,
                   s.decisions, s.discussion_points, s.key_takeaways
            FROM meetings m
            LEFT JOIN summaries s ON s.meeting_id = m.id
            WHERE m.id = %s AND m.user_id = %s
            """,
            (meeting_uuid, context.user_id),
        )
        if not meeting:
            return "No meeting with that id belongs to this user."
        if not meeting.get("short_summary"):
            return f"{meeting['title']} ({iso_date(meeting['meeting_date'])}) does not have a generated summary yet."

        tasks = fetch_all(
            """
            SELECT task_description, assigned_to, deadline, priority, status
            FROM action_items
            WHERE meeting_id = %s
            ORDER BY created_at
            """,
            (meeting_uuid,),
        )
        context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], meeting["short_summary"])
        task_lines = [
            f"- {task['task_description']} | {task['assigned_to']} | {task['deadline']} | {task['priority']} | {task['status']}"
            for task in tasks
        ] or ["- No action items saved."]
        return "\n".join([
            f"Title: {meeting['title']}",
            f"Date: {iso_date(meeting['meeting_date'])}",
            f"Short summary: {meeting['short_summary']}",
            f"Detailed summary: {meeting['detailed_summary']}",
            f"Decisions: {meeting['decisions'] or []}",
            f"Discussion points: {meeting['discussion_points'] or []}",
            f"Key takeaways: {meeting['key_takeaways'] or []}",
            "Action items:",
            *task_lines,
        ])

    @tool
    def search_previous_meetings(query: str) -> str:
        """Search this user's saved transcripts and return matching excerpts with the meeting title and date."""
        text = str(query or "").strip()
        if len(text) < 2 or len(text) > 500:
            return "The search query must be between 2 and 500 characters."
        try:
            matches = search_meetings(context.user_id, text, k=4)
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
        """List this user's action items that are still Pending or In Progress."""
        rows = fetch_all(
            """
            SELECT a.task_description, a.assigned_to, a.deadline, a.priority, a.status,
                   m.id AS meeting_id, m.title, m.meeting_date
            FROM action_items a
            JOIN meetings m ON m.id = a.meeting_id
            WHERE m.user_id = %s AND a.status IN ('Pending', 'In Progress')
            ORDER BY a.deadline_date NULLS LAST, a.created_at DESC
            LIMIT 30
            """,
            (context.user_id,),
        )
        if not rows:
            return "This user has no pending or in-progress action items."
        for row in rows:
            context.add_source(row["meeting_id"], row["title"], row["meeting_date"], row["task_description"])
        return "\n".join(_format_task(row) for row in rows)

    @tool
    def get_tasks_by_assignee(name: str) -> str:
        """List action items assigned to one person. Use the person's name exactly; do not guess it."""
        person = str(name or "").strip()
        if "%" in person or "_" in person or not NAME_PATTERN.fullmatch(person):
            return "The assignee name is not valid. Ask the user for a name and do not guess."
        rows = fetch_all(
            """
            SELECT a.task_description, a.assigned_to, a.deadline, a.priority, a.status,
                   m.id AS meeting_id, m.title, m.meeting_date
            FROM action_items a
            JOIN meetings m ON m.id = a.meeting_id
            WHERE m.user_id = %s AND lower(a.assigned_to) = lower(%s)
            ORDER BY a.created_at DESC
            LIMIT 30
            """,
            (context.user_id, person),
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
        meeting = fetch_one(
            """
            SELECT m.id, m.title, m.meeting_date, s.short_summary, s.decisions, s.future_plans, s.key_takeaways
            FROM meetings m
            LEFT JOIN summaries s ON s.meeting_id = m.id
            WHERE m.id = %s AND m.user_id = %s
            """,
            (meeting_uuid, context.user_id),
        )
        if not meeting:
            return "No meeting with that id belongs to this user."
        if not meeting.get("short_summary"):
            return "This meeting has no saved summary yet. Ask the user to generate one. Do not write a report from outside knowledge."
        tasks = fetch_all(
            """
            SELECT task_description, assigned_to, deadline, priority, status
            FROM action_items
            WHERE meeting_id = %s AND status <> 'Completed'
            ORDER BY created_at
            """,
            (meeting_uuid,),
        )
        context.add_source(meeting["id"], meeting["title"], meeting["meeting_date"], meeting["short_summary"])
        task_lines = [
            f"- {task['task_description']} | {task['assigned_to']} | {task['deadline']} | {task['status']}"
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
        search_previous_meetings,
        get_pending_tasks,
        get_tasks_by_assignee,
        generate_followup_report,
    ]
