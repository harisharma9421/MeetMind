import { query } from '../config/db.js';

const ITEM_SELECT = `
  SELECT a.id, a.meeting_id, a.task_description, a.assigned_to, a.deadline, a.deadline_date,
         a.priority, a.status, a.ai_generated, a.created_at, a.updated_at,
         m.title AS meeting_title, m.meeting_date
  FROM action_items a
  JOIN meetings m ON m.id = a.meeting_id
`;

export async function listActionItems(userId, filters) {
  const params = [userId];
  const clauses = ['m.user_id = $1'];

  if (filters.meetingId) {
    params.push(filters.meetingId);
    clauses.push(`a.meeting_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`a.status = $${params.length}`);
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

export async function listForMeeting(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, task_description, assigned_to, deadline, deadline_date,
            priority, status, ai_generated, created_at, updated_at
     FROM action_items
     WHERE meeting_id = $1
     ORDER BY created_at`,
    [meetingId],
  );
  return result.rows;
}

export async function listAssignees(userId) {
  const result = await query(
    `SELECT DISTINCT a.assigned_to
     FROM action_items a
     JOIN meetings m ON m.id = a.meeting_id
     WHERE m.user_id = $1
     ORDER BY a.assigned_to`,
    [userId],
  );
  return result.rows.map((row) => row.assigned_to);
}

export async function createActionItem({ meetingId, taskDescription, assignedTo, deadline, deadlineDate, priority }) {
  const result = await query(
    `INSERT INTO action_items (
       meeting_id, task_description, assigned_to, deadline, deadline_date, priority, status, ai_generated
     )
     VALUES ($1, $2, $3, $4, $5, $6, 'Pending', FALSE)
     RETURNING id, meeting_id, task_description, assigned_to, deadline, deadline_date,
               priority, status, ai_generated, created_at, updated_at`,
    [meetingId, taskDescription, assignedTo, deadline, deadlineDate, priority],
  );
  return result.rows[0];
}

export async function updateActionItem(itemId, userId, fields) {
  const result = await query(
    `UPDATE action_items a
     SET task_description = $1,
         assigned_to = $2,
         deadline = $3,
         deadline_date = $4,
         priority = $5,
         status = $6,
         updated_at = NOW()
     FROM meetings m
     WHERE a.id = $7 AND a.meeting_id = m.id AND m.user_id = $8
     RETURNING a.id, a.meeting_id, a.task_description, a.assigned_to, a.deadline, a.deadline_date,
               a.priority, a.status, a.ai_generated, a.created_at, a.updated_at`,
    [
      fields.taskDescription,
      fields.assignedTo,
      fields.deadline,
      fields.deadlineDate,
      fields.priority,
      fields.status,
      itemId,
      userId,
    ],
  );
  return result.rows[0] || null;
}

export async function deleteActionItem(itemId, userId) {
  const result = await query(
    `DELETE FROM action_items a
     USING meetings m
     WHERE a.id = $1 AND a.meeting_id = m.id AND m.user_id = $2
     RETURNING a.id`,
    [itemId, userId],
  );
  return result.rows[0] || null;
}
