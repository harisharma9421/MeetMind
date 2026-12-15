import { query } from '../config/db.js';

export async function recordAudit({ workspaceId, actorId, action, resourceType, resourceId = null, metadata = {}, ipAddress = null }) {
  try {
    await query(
      `INSERT INTO audit_logs (workspace_id, actor_id, action, resource_type, resource_id, metadata, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [workspaceId || null, actorId || null, action, resourceType, resourceId ? String(resourceId) : null, JSON.stringify(metadata || {}), ipAddress],
    );
  } catch (error) {
    console.error('Audit log insert failed:', error.message);
  }
}

export async function listAuditLogs(workspaceId, limit = 100) {
  const result = await query(
    `SELECT a.id, a.workspace_id, a.actor_id, a.action, a.resource_type, a.resource_id,
            a.metadata, a.ip_address, a.created_at,
            u.name AS actor_name, u.email AS actor_email
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.workspace_id = $1
     ORDER BY a.created_at DESC
     LIMIT $2`,
    [workspaceId, limit],
  );
  return result.rows;
}

export async function listComments({ workspaceId, meetingId = null, actionItemId = null }) {
  const clauses = ['c.workspace_id = $1'];
  const params = [workspaceId];
  if (meetingId) {
    params.push(meetingId);
    clauses.push(`c.meeting_id = $${params.length}`);
  }
  if (actionItemId) {
    params.push(actionItemId);
    clauses.push(`c.action_item_id = $${params.length}`);
  }
  const result = await query(
    `SELECT c.id, c.workspace_id, c.meeting_id, c.action_item_id, c.author_id, c.body,
            c.created_at, c.updated_at, u.name AS author_name, u.email AS author_email
     FROM comments c
     JOIN users u ON u.id = c.author_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY c.created_at ASC`,
    params,
  );
  return result.rows;
}

export async function createComment({ workspaceId, meetingId = null, actionItemId = null, authorId, body }) {
  const result = await query(
    `INSERT INTO comments (workspace_id, meeting_id, action_item_id, author_id, body)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, workspace_id, meeting_id, action_item_id, author_id, body, created_at, updated_at`,
    [workspaceId, meetingId, actionItemId, authorId, body],
  );
  return result.rows[0];
}

export async function createNotification({ userId, workspaceId = null, type, title, body = '', link = null }) {
  const result = await query(
    `INSERT INTO notifications (user_id, workspace_id, type, title, body, link)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, user_id, workspace_id, type, title, body, link, read_at, created_at`,
    [userId, workspaceId, type, title, body, link],
  );
  return result.rows[0];
}

export async function listNotifications(userId, workspaceId = null, limit = 50) {
  const params = [userId];
  let wsClause = '';
  if (workspaceId) {
    params.push(workspaceId);
    wsClause = `AND (workspace_id = $${params.length} OR workspace_id IS NULL)`;
  }
  params.push(limit);
  const result = await query(
    `SELECT id, user_id, workspace_id, type, title, body, link, read_at, created_at
     FROM notifications
     WHERE user_id = $1 ${wsClause}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

export async function markNotificationRead(notificationId, userId) {
  const result = await query(
    `UPDATE notifications SET read_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id, read_at`,
    [notificationId, userId],
  );
  return result.rows[0] || null;
}

export async function markAllNotificationsRead(userId, workspaceId = null) {
  const params = [userId];
  let wsClause = '';
  if (workspaceId) {
    params.push(workspaceId);
    wsClause = `AND (workspace_id = $${params.length} OR workspace_id IS NULL)`;
  }
  await query(
    `UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL ${wsClause}`,
    params,
  );
}

export async function shareMeeting({ meetingId, sharedWithUserId, permission, createdBy }) {
  const result = await query(
    `INSERT INTO meeting_shares (meeting_id, shared_with_user_id, permission, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (meeting_id, shared_with_user_id) DO UPDATE SET permission = EXCLUDED.permission
     RETURNING id, meeting_id, shared_with_user_id, permission, created_at`,
    [meetingId, sharedWithUserId, permission, createdBy],
  );
  return result.rows[0];
}

export async function listMeetingShares(meetingId) {
  const result = await query(
    `SELECT ms.id, ms.meeting_id, ms.shared_with_user_id, ms.permission, ms.created_at,
            u.name, u.email
     FROM meeting_shares ms
     JOIN users u ON u.id = ms.shared_with_user_id
     WHERE ms.meeting_id = $1
     ORDER BY u.name`,
    [meetingId],
  );
  return result.rows;
}
