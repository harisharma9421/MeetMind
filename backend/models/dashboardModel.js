import { query } from '../config/db.js';

export async function getStats(workspaceId) {
  const counts = await query(
    `SELECT
       (SELECT COUNT(*)::int FROM meetings WHERE workspace_id = $1) AS total_meetings,
       (SELECT COUNT(*)::int
          FROM action_items a
          JOIN meetings m ON m.id = a.meeting_id
          WHERE m.workspace_id = $1 AND a.approval_status = 'approved') AS total_action_items,
       (SELECT COUNT(*)::int
          FROM action_items a
          JOIN meetings m ON m.id = a.meeting_id
          WHERE m.workspace_id = $1 AND a.approval_status = 'approved' AND a.status = 'backlog') AS backlog_tasks,
       (SELECT COUNT(*)::int
          FROM action_items a
          JOIN meetings m ON m.id = a.meeting_id
          WHERE m.workspace_id = $1 AND a.approval_status = 'approved' AND a.status = 'doing') AS doing_tasks,
       (SELECT COUNT(*)::int
          FROM action_items a
          JOIN meetings m ON m.id = a.meeting_id
          WHERE m.workspace_id = $1 AND a.approval_status = 'approved' AND a.status = 'review') AS review_tasks,
       (SELECT COUNT(*)::int
          FROM action_items a
          JOIN meetings m ON m.id = a.meeting_id
          WHERE m.workspace_id = $1 AND a.approval_status = 'approved' AND a.status = 'done') AS done_tasks`,
    [workspaceId],
  );

  const recent = await query(
    `SELECT m.id, m.title, m.meeting_date, m.processing_status, m.duration_seconds, m.created_at,
            (SELECT COUNT(*)::int FROM participants p WHERE p.meeting_id = m.id) AS participant_count,
            (SELECT COUNT(*)::int FROM action_items a WHERE a.meeting_id = m.id AND a.approval_status = 'approved') AS action_item_count
     FROM meetings m
     WHERE m.workspace_id = $1
     ORDER BY m.created_at DESC
     LIMIT 5`,
    [workspaceId],
  );

  const deadlines = await query(
    `SELECT a.id, a.title, a.task_description, a.assigned_to, a.deadline, a.deadline_date, a.priority, a.status,
            m.id AS meeting_id, m.title AS meeting_title
     FROM action_items a
     JOIN meetings m ON m.id = a.meeting_id
     WHERE m.workspace_id = $1
       AND a.approval_status = 'approved'
       AND a.status <> 'done'
       AND a.deadline_date IS NOT NULL
       AND a.deadline_date >= CURRENT_DATE
     ORDER BY a.deadline_date ASC
     LIMIT 6`,
    [workspaceId],
  );

  const activity = await query(
    `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
            COUNT(*)::int AS count
     FROM meetings
     WHERE workspace_id = $1
       AND created_at >= date_trunc('month', NOW()) - INTERVAL '5 months'
     GROUP BY 1
     ORDER BY 1`,
    [workspaceId],
  );

  const c = counts.rows[0];
  return {
    counts: {
      ...c,
      pending_tasks: c.backlog_tasks,
      in_progress_tasks: (c.doing_tasks || 0) + (c.review_tasks || 0),
      completed_tasks: c.done_tasks,
    },
    recent: recent.rows,
    deadlines: deadlines.rows,
    activity: activity.rows,
  };
}
