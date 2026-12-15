import { query } from '../config/db.js';
import { httpError } from '../utils/httpError.js';

export const ROLE_RANK = {
  Viewer: 1,
  Member: 2,
  Admin: 3,
  Owner: 4,
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return UUID_REGEX.test(String(value || ''));
}

export function validateUuidParams(...names) {
  return (req, res, next) => {
    for (const name of names) {
      const value = req.params[name];
      if (value !== undefined && !isUuid(value)) {
        next(httpError(400, `Invalid ${name} identifier.`));
        return;
      }
    }
    next();
  };
}

export async function resolveWorkspaceContext(req, res, next) {
  try {
    const requestedId =
      req.headers['x-workspace-id'] ||
      req.query.workspaceId ||
      req.body?.workspaceId ||
      req.params?.workspaceId ||
      null;

    if (requestedId) {
      if (!isUuid(requestedId)) {
        throw httpError(400, 'Invalid workspace identifier.');
      }
      const result = await query(
        `SELECT w.id, w.name, w.slug, w.owner_id, w.retention_days, w.require_consent_default, wm.role
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
         WHERE wm.workspace_id = $1 AND wm.user_id = $2`,
        [requestedId, req.user.id],
      );
      if (!result.rows[0]) {
        throw httpError(403, 'You do not have access to this workspace.');
      }
      req.workspace = result.rows[0];
      next();
      return;
    }

    const fallback = await query(
      `SELECT w.id, w.name, w.slug, w.owner_id, w.retention_days, w.require_consent_default, wm.role
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = $1
       ORDER BY CASE wm.role WHEN 'Owner' THEN 0 WHEN 'Admin' THEN 1 WHEN 'Member' THEN 2 ELSE 3 END,
                wm.joined_at ASC
       LIMIT 1`,
      [req.user.id],
    );

    if (!fallback.rows[0]) {
      throw httpError(403, 'No workspace membership found for this account.');
    }
    req.workspace = fallback.rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(minRole) {
  const minRank = ROLE_RANK[minRole] || 99;
  return (req, res, next) => {
    const currentRole = req.workspace?.role;
    const rank = ROLE_RANK[currentRole] || 0;
    if (rank < minRank) {
      next(httpError(403, `This action requires ${minRole} workspace permissions or higher.`));
      return;
    }
    next();
  };
}

export function hasMinRole(role, minRole) {
  return (ROLE_RANK[role] || 0) >= (ROLE_RANK[minRole] || 99);
}
