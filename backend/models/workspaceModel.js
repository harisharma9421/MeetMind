import crypto from 'crypto';
import { query, withTransaction } from '../config/db.js';

function slugify(name) {
  const base = String(name || 'workspace')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'workspace';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

export async function listUserWorkspaces(userId) {
  const result = await query(
    `SELECT w.id, w.name, w.slug, w.owner_id, w.retention_days, w.require_consent_default,
            w.created_at, w.updated_at, wm.role, wm.joined_at,
            (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS member_count,
            (SELECT COUNT(*)::int FROM meetings mt WHERE mt.workspace_id = w.id) AS meeting_count
     FROM workspace_members wm
     JOIN workspaces w ON w.id = wm.workspace_id
     WHERE wm.user_id = $1
     ORDER BY CASE wm.role WHEN 'Owner' THEN 0 WHEN 'Admin' THEN 1 WHEN 'Member' THEN 2 ELSE 3 END,
              wm.joined_at ASC`,
    [userId],
  );
  return result.rows;
}

export async function ensurePersonalWorkspace(client, user) {
  const existing = await client.query(
    `SELECT workspace_id FROM workspace_members WHERE user_id = $1 LIMIT 1`,
    [user.id],
  );
  if (existing.rows[0]) return existing.rows[0].workspace_id;

  const wsName = `${String(user.name || 'Personal').slice(0, 90)}'s Workspace`;
  const ws = await client.query(
    `INSERT INTO workspaces (name, slug, owner_id)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [wsName, slugify(wsName), user.id],
  );
  const workspaceId = ws.rows[0].id;
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role, invited_by)
     VALUES ($1, $2, 'Owner', $2)`,
    [workspaceId, user.id],
  );
  return workspaceId;
}

export async function createWorkspace({ name, ownerId, retentionDays = 90, requireConsentDefault = true }) {
  return withTransaction(async (client) => {
    const wsResult = await client.query(
      `INSERT INTO workspaces (name, slug, owner_id, retention_days, require_consent_default)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, slug, owner_id, retention_days, require_consent_default, created_at, updated_at`,
      [name, slugify(name), ownerId, retentionDays, requireConsentDefault],
    );
    const workspace = wsResult.rows[0];
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, invited_by)
       VALUES ($1, $2, 'Owner', $2)`,
      [workspace.id, ownerId],
    );
    return workspace;
  });
}

export async function updateWorkspace(workspaceId, { name, retentionDays, requireConsentDefault }) {
  const result = await query(
    `UPDATE workspaces
     SET name = COALESCE($1, name),
         retention_days = COALESCE($2, retention_days),
         require_consent_default = COALESCE($3, require_consent_default),
         updated_at = NOW()
     WHERE id = $4
     RETURNING id, name, slug, owner_id, retention_days, require_consent_default, created_at, updated_at`,
    [name ?? null, retentionDays ?? null, requireConsentDefault ?? null, workspaceId],
  );
  return result.rows[0] || null;
}

export async function deleteWorkspace(workspaceId) {
  const result = await query(`DELETE FROM workspaces WHERE id = $1 RETURNING id, name`, [workspaceId]);
  return result.rows[0] || null;
}

export async function listMembers(workspaceId) {
  const result = await query(
    `SELECT wm.id, wm.workspace_id, wm.user_id, wm.role, wm.joined_at,
            u.name, u.email
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1
     ORDER BY CASE wm.role WHEN 'Owner' THEN 0 WHEN 'Admin' THEN 1 WHEN 'Member' THEN 2 ELSE 3 END,
              wm.joined_at ASC`,
    [workspaceId],
  );
  return result.rows;
}

export async function updateMemberRole(workspaceId, targetUserId, role) {
  const result = await query(
    `UPDATE workspace_members
     SET role = $1
     WHERE workspace_id = $2 AND user_id = $3
     RETURNING id, workspace_id, user_id, role, joined_at`,
    [role, workspaceId, targetUserId],
  );
  return result.rows[0] || null;
}

export async function removeMember(workspaceId, targetUserId) {
  const result = await query(
    `DELETE FROM workspace_members
     WHERE workspace_id = $1 AND user_id = $2 AND role <> 'Owner'
     RETURNING id, user_id`,
    [workspaceId, targetUserId],
  );
  return result.rows[0] || null;
}

export function extractInviteToken(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('invite=')) {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `http://local/${trimmed.replace(/^\/+/, '')}`);
      const q = parsed.searchParams.get('invite');
      if (q) return q.trim();
    }
  } catch {
    // Fall back to raw trimmed token
  }
  return trimmed;
}

export async function isMemberByEmail(workspaceId, email) {
  const result = await query(
    `SELECT wm.id, wm.role
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1 AND LOWER(u.email) = LOWER($2)
     LIMIT 1`,
    [workspaceId, email],
  );
  return result.rows[0] || null;
}

export async function createInvitation({ workspaceId, email, role, invitedBy }) {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return withTransaction(async (client) => {
    await client.query(
      `DELETE FROM workspace_invitations
       WHERE workspace_id = $1 AND LOWER(email) = LOWER($2) AND accepted_at IS NULL`,
      [workspaceId, email],
    );
    const result = await client.query(
      `INSERT INTO workspace_invitations (workspace_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days')
       RETURNING id, workspace_id, email, role, expires_at, created_at`,
      [workspaceId, email.toLowerCase(), role, tokenHash, invitedBy],
    );
    return { invitation: result.rows[0], token: rawToken };
  });
}

export async function refreshInvitationToken(invitationId, workspaceId) {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const result = await query(
    `UPDATE workspace_invitations
     SET token_hash = $1,
         expires_at = NOW() + INTERVAL '7 days'
     WHERE id = $2 AND workspace_id = $3 AND accepted_at IS NULL
     RETURNING id, workspace_id, email, role, expires_at, created_at`,
    [tokenHash, invitationId, workspaceId],
  );
  if (!result.rows[0]) return null;
  return { invitation: result.rows[0], token: rawToken };
}

export async function deleteInvitation(invitationId, workspaceId) {
  const result = await query(
    `DELETE FROM workspace_invitations
     WHERE id = $1 AND workspace_id = $2 AND accepted_at IS NULL
     RETURNING id, email`,
    [invitationId, workspaceId],
  );
  return result.rows[0] || null;
}

export async function listInvitations(workspaceId) {
  const result = await query(
    `SELECT id, workspace_id, email, role, expires_at, accepted_at, created_at
     FROM workspace_invitations
     WHERE workspace_id = $1 AND accepted_at IS NULL
     ORDER BY created_at DESC`,
    [workspaceId],
  );
  return result.rows;
}

export async function acceptInvitation(rawInput, user) {
  const token = extractInviteToken(rawInput);
  if (!token || token.length < 10) {
    return { status: 'invalid' };
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return withTransaction(async (client) => {
    const invResult = await client.query(
      `SELECT wi.id, wi.workspace_id, wi.email, wi.role, wi.expires_at, wi.accepted_at, w.name AS workspace_name
       FROM workspace_invitations wi
       JOIN workspaces w ON w.id = wi.workspace_id
       WHERE wi.token_hash = $1`,
      [tokenHash],
    );
    const inv = invResult.rows[0];
    if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) {
      return { status: 'invalid' };
    }
    if (inv.email.toLowerCase() !== String(user.email || '').toLowerCase()) {
      return { status: 'email_mismatch', invitedEmail: inv.email };
    }
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [inv.workspace_id, user.id, inv.role],
    );
    await client.query(`UPDATE workspace_invitations SET accepted_at = NOW() WHERE id = $1`, [inv.id]);
    return {
      status: 'accepted',
      workspaceId: inv.workspace_id,
      workspaceName: inv.workspace_name,
      role: inv.role,
    };
  });
}

export async function listTeams(workspaceId) {
  const result = await query(
    `SELECT t.id, t.workspace_id, t.name, t.description, t.created_at,
            COALESCE(
              (SELECT json_agg(json_build_object('userId', u.id, 'name', u.name, 'email', u.email) ORDER BY u.name)
               FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = t.id),
              '[]'::json
            ) AS members
     FROM teams t
     WHERE t.workspace_id = $1
     ORDER BY t.name`,
    [workspaceId],
  );
  return result.rows;
}

export async function createTeam({ workspaceId, name, description }) {
  const result = await query(
    `INSERT INTO teams (workspace_id, name, description)
     VALUES ($1, $2, $3)
     RETURNING id, workspace_id, name, description, created_at`,
    [workspaceId, name, description || ''],
  );
  return result.rows[0];
}

export async function addTeamMember(teamId, workspaceId, userId) {
  const result = await query(
    `INSERT INTO team_members (team_id, user_id)
     SELECT t.id, wm.user_id
     FROM teams t
     JOIN workspace_members wm ON wm.workspace_id = t.workspace_id AND wm.user_id = $3
     WHERE t.id = $1 AND t.workspace_id = $2
     ON CONFLICT (team_id, user_id) DO NOTHING
     RETURNING team_id, user_id`,
    [teamId, workspaceId, userId],
  );
  return result.rows[0] || null;
}

export async function listProjects(workspaceId) {
  const result = await query(
    `SELECT p.id, p.workspace_id, p.name, p.description, p.status, p.created_at, p.updated_at,
            (SELECT COUNT(*)::int FROM meetings m WHERE m.project_id = p.id) AS meeting_count
     FROM projects p
     WHERE p.workspace_id = $1
     ORDER BY p.status ASC, p.created_at DESC`,
    [workspaceId],
  );
  return result.rows;
}

export async function createProject({ workspaceId, name, description, createdBy }) {
  const result = await query(
    `INSERT INTO projects (workspace_id, name, description, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id, workspace_id, name, description, status, created_by, created_at, updated_at`,
    [workspaceId, name, description || '', createdBy],
  );
  return result.rows[0];
}

export async function updateProject(projectId, workspaceId, { name, description, status }) {
  const result = await query(
    `UPDATE projects
     SET name = COALESCE($1, name),
         description = COALESCE($2, description),
         status = COALESCE($3, status),
         updated_at = NOW()
     WHERE id = $4 AND workspace_id = $5
     RETURNING id, workspace_id, name, description, status, created_at, updated_at`,
    [name ?? null, description ?? null, status ?? null, projectId, workspaceId],
  );
  return result.rows[0] || null;
}
