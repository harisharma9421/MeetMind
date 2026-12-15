import { query, withTransaction } from '../config/db.js';

export async function createConversation(userId, title, { workspaceId = null, projectId = null, meetingId = null } = {}) {
  const result = await query(
    `INSERT INTO conversations (user_id, workspace_id, project_id, meeting_id, title)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, user_id, workspace_id, project_id, meeting_id, title, created_at`,
    [userId, workspaceId, projectId, meetingId, title || 'New conversation'],
  );
  return result.rows[0];
}

export async function findConversation(conversationId, userId, workspaceId = null) {
  const params = [conversationId, userId];
  let wsClause = '';
  if (workspaceId) {
    params.push(workspaceId);
    wsClause = `AND (workspace_id = $${params.length} OR workspace_id IS NULL)`;
  }
  const result = await query(
    `SELECT id, user_id, workspace_id, project_id, meeting_id, title, created_at
     FROM conversations
     WHERE id = $1 AND user_id = $2 ${wsClause}`,
    params,
  );
  return result.rows[0] || null;
}

export async function deleteConversation(conversationId, userId) {
  await query(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
}

export async function listConversations(userId, workspaceId = null) {
  const params = [userId];
  let wsClause = '';
  if (workspaceId) {
    params.push(workspaceId);
    wsClause = `AND (workspace_id = $${params.length} OR workspace_id IS NULL)`;
  }
  const result = await query(
    `SELECT id, workspace_id, project_id, meeting_id, title, created_at
     FROM conversations
     WHERE user_id = $1 ${wsClause}
     ORDER BY created_at DESC`,
    params,
  );
  return result.rows;
}

export async function recentMessages(conversationId, userId, limit = 8) {
  const result = await query(
    `SELECT role, message
     FROM chat_history
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at DESC
     LIMIT $3`,
    [conversationId, userId, limit],
  );
  return result.rows.reverse();
}

export async function listMessages(conversationId, userId) {
  const result = await query(
    `SELECT id, role, message, sources, created_at
     FROM chat_history
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at`,
    [conversationId, userId],
  );
  return result.rows;
}

export async function appendExchange({ userId, conversationId, userMessage, assistantMessage, sources }) {
  return withTransaction(async (client) => {
    const userRow = await client.query(
      `INSERT INTO chat_history (user_id, conversation_id, role, message)
       VALUES ($1, $2, 'user', $3)
       RETURNING id, role, message, sources, created_at`,
      [userId, conversationId, userMessage],
    );
    const assistantRow = await client.query(
      `INSERT INTO chat_history (user_id, conversation_id, role, message, sources)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb)
       RETURNING id, role, message, sources, created_at`,
      [userId, conversationId, assistantMessage, JSON.stringify(sources || [])],
    );
    return [userRow.rows[0], assistantRow.rows[0]];
  });
}
