import crypto from 'crypto';
import { query, withTransaction } from '../config/db.js';

export function extractResetToken(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('token=') || trimmed.includes('reset=')) {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `http://local/${trimmed.replace(/^\/+/, '')}`);
      const t = parsed.searchParams.get('token') || parsed.searchParams.get('reset');
      if (t) return t.trim();
    }
  } catch {
    // Fall back to raw trimmed token
  }
  return trimmed;
}

export async function createUser({ name, email, passwordHash }) {
  const result = await query(
    `INSERT INTO users (name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, name, email, created_at`,
    [name, email, passwordHash],
  );
  return result.rows[0];
}

export async function findUserByEmail(email) {
  const result = await query(
    `SELECT id, name, email, password_hash, created_at
     FROM users
     WHERE LOWER(email) = LOWER($1)`,
    [email],
  );
  return result.rows[0] || null;
}

export async function findUserById(id) {
  const result = await query(
    `SELECT id, name, email, created_at
     FROM users
     WHERE id = $1`,
    [id],
  );
  return result.rows[0] || null;
}

export async function createPasswordResetToken(userId) {
  const rawToken = crypto.randomBytes(18).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return withTransaction(async (client) => {
    await client.query(
      `DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL`,
      [userId],
    );
    const inserted = await client.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '30 minutes')
       RETURNING id, expires_at, created_at`,
      [userId, tokenHash],
    );
    return { token: rawToken, expiresAt: inserted.rows[0].expires_at };
  });
}

export async function consumePasswordResetToken({ token, passwordHash }) {
  const cleaned = extractResetToken(token);
  if (!cleaned || cleaned.length < 12) {
    return { status: 'invalid' };
  }
  const tokenHash = crypto.createHash('sha256').update(cleaned).digest('hex');
  return withTransaction(async (client) => {
    const found = await client.query(
      `SELECT id, user_id, expires_at, used_at
       FROM password_reset_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );
    const row = found.rows[0];
    if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
      return { status: 'invalid' };
    }
    const updatedUser = await client.query(
      `UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id, name, email`,
      [passwordHash, row.user_id],
    );
    if (!updatedUser.rows[0]) {
      return { status: 'invalid' };
    }
    await client.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);
    return { status: 'reset', user: updatedUser.rows[0] };
  });
}
