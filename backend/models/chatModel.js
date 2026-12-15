import { query, withTransaction } from '../config/db.js';

export async function createConversation(userId, title) {
  const result = await query(
    `INSERT INTO conversations (user_id, title)
     VALUES ($1, $2)
     RETURNING id, user_id, title, created_at`,
    [userId, title || 'New conversation'],
  );
  return result.rows[0];
}

export async function findConversation(conversationId, userId) {
  const result = await query(
    `SELECT id, user_id, title, created_at
     FROM conversations
     WHERE id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
  return result.rows[0] || null;
}

export async function deleteConversation(conversationId, userId) {
  await query(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
}

export async function listConversations(userId) {
  const result = await query(
    `SELECT id, title, created_at
     FROM conversations
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId],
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
