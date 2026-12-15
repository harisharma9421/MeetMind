import { query } from '../config/db.js';

const ITEM_SELECT = `
  SELECT a.id, a.meeting_id, a.workspace_id, a.task_description, a.assigned_to, a.assignee_user_id,
         a.deadline, a.deadline_date, a.priority, a.status, a.ai_generated, a.approval_status,
         a.evidence_segment_ids, a.evidence_quote, a.start_ms, a.depends_on_id, a.reminder_at,
         a.created_at, a.updated_at, m.title AS meeting_title, m.meeting_date, m.project_id
  FROM action_items a
  JOIN meetings m ON m.id = a.meeting_id
`;

export async function listActionItems(workspaceId, filters) {
  const params = [workspaceId];
  const clauses = ['m.workspace_id = $1'];

  if (filters.meetingId) {
    params.push(filters.meetingId);
    clauses.push(`a.meeting_id = $${params.length}`);
  }
  if (filters.projectId) {
    params.push(filters.projectId);
    clauses.push(`m.project_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`a.status = $${params.length}`);
  }
  if (filters.approvalStatus) {
    params.push(filters.approvalStatus);
    clauses.push(`a.approval_status = $${params.length}`);
  }
  if (filters.priority) {
    params.push(filters.priority);
    clauses.push(`lower(a.priority) = lower($${params.length})`);
  }
  if (filters.assignee) {
    params.push(filters.assignee);
    clauses.push(`a.assigned_to = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    clauses.push(`a.task_description ILIKE $${params.length}`);
  }

  const result = await query(
    `${ITEM_SELECT}
     WHERE ${clauses.join(' AND ')}
     ORDER BY
       CASE a.status WHEN 'Pending' THEN 0 WHEN 'In Progress' THEN 1 ELSE 2 END,
       a.deadline_date NULLS LAST,
       a.created_at DESC`,
    params,
  );
  return result.rows;
}

export async function findInWorkspace(itemId, workspaceId) {
  const result = await query(
    `${ITEM_SELECT}
     WHERE a.id = $1 AND m.workspace_id = $2`,
    [itemId, workspaceId],
  );
  return result.rows[0] || null;
}

export async function listForMeeting(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, workspace_id, task_description, assigned_to, assignee_user_id,
            deadline, deadline_date, priority, status, ai_generated, approval_status,
            evidence_segment_ids, evidence_quote, start_ms, depends_on_id, reminder_at,
            created_at, updated_at
     FROM action_items
     WHERE meeting_id = $1
     ORDER BY created_at`,
    [meetingId],
  );
  return result.rows;
}

export async function listAssignees(workspaceId) {
  const result = await query(
    `SELECT DISTINCT a.assigned_to
     FROM action_items a
     JOIN meetings m ON m.id = a.meeting_id
     WHERE m.workspace_id = $1
     ORDER BY a.assigned_to`,
    [workspaceId],
  );
  return result.rows.map((row) => row.assigned_to);
}

export async function createActionItem({ meetingId, workspaceId, taskDescription, assignedTo, deadline, deadlineDate, priority, dependsOnId = null, reminderAt = null }) {
  const result = await query(
    `INSERT INTO action_items (
       meeting_id, workspace_id, task_description, assigned_to, deadline, deadline_date,
       priority, status, ai_generated, approval_status, depends_on_id, reminder_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Pending', FALSE, 'approved', $8, $9)
     RETURNING id, meeting_id, workspace_id, task_description, assigned_to, deadline, deadline_date,
               priority, status, ai_generated, approval_status, depends_on_id, reminder_at, created_at, updated_at`,
    [meetingId, workspaceId, taskDescription, assignedTo, deadline, deadlineDate, priority, dependsOnId, reminderAt],
  );
  return result.rows[0];
}

export async function updateActionItem(itemId, workspaceId, fields) {
  const result = await query(
    `UPDATE action_items a
     SET task_description = $1,
         assigned_to = $2,
         deadline = $3,
         deadline_date = $4,
         priority = $5,
         status = $6,
         approval_status = COALESCE($7, a.approval_status),
         depends_on_id = CASE WHEN $8::boolean THEN $9 ELSE a.depends_on_id END,
         reminder_at = CASE WHEN $10::boolean THEN $11 ELSE a.reminder_at END,
         updated_at = NOW()
     FROM meetings m
     WHERE a.id = $12 AND a.meeting_id = m.id AND m.workspace_id = $13
     RETURNING a.id, a.meeting_id, a.workspace_id, a.task_description, a.assigned_to, a.deadline, a.deadline_date,
               a.priority, a.status, a.ai_generated, a.approval_status, a.depends_on_id, a.reminder_at,
               a.created_at, a.updated_at`,
    [
      fields.taskDescription,
      fields.assignedTo,
      fields.deadline,
      fields.deadlineDate,
      fields.priority,
      fields.status,
      fields.approvalStatus || null,
      fields.dependsOnId !== undefined,
      fields.dependsOnId ?? null,
      fields.reminderAt !== undefined,
      fields.reminderAt ?? null,
      itemId,
      workspaceId,
    ],
  );
  return result.rows[0] || null;
}

export async function deleteActionItem(itemId, workspaceId) {
  const result = await query(
    `DELETE FROM action_items a
     USING meetings m
     WHERE a.id = $1 AND a.meeting_id = m.id AND m.workspace_id = $2
     RETURNING a.id`,
    [itemId, workspaceId],
  );
  return result.rows[0] || null;
}
