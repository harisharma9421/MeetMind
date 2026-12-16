import { createHash } from 'crypto';
import { query, withTransaction } from '../config/db.js';

const ITEM_SELECT = `
  SELECT a.id, a.meeting_id, a.workspace_id, a.title, a.task_description, a.assigned_to, a.assignee_user_id,
         a.deadline, a.deadline_date, a.priority, a.status, a.position, a.completed_at,
         a.ai_generated, a.approval_status, a.approved_at, a.approved_by, a.suggestion_key,
         a.evidence_segment_ids, a.evidence_quote, a.start_ms, a.depends_on_id, a.reminder_at,
         a.created_at, a.updated_at, m.title AS meeting_title, m.meeting_date, m.project_id
  FROM action_items a
  JOIN meetings m ON m.id = a.meeting_id
`;

function deriveTitle(title, taskDescription) {
  const cleanTitle = String(title || '').trim();
  if (cleanTitle) return cleanTitle.slice(0, 240);
  const desc = String(taskDescription || '').trim();
  const firstLine = desc.split(/\r?\n/)[0] || desc;
  return firstLine.slice(0, 160);
}

export async function listActionItems(workspaceId, filters = {}) {
  const params = [workspaceId];
  // Strict server-side isolation: Kanban, Calendar, Action Items, and exports ONLY return approved tasks.
  const clauses = ['m.workspace_id = $1', `a.approval_status = 'approved'`];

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
  if (filters.priority) {
    params.push(filters.priority);
    clauses.push(`lower(a.priority) = lower($${params.length})`);
  }
  if (filters.assignee) {
    params.push(filters.assignee);
    clauses.push(`a.assigned_to = $${params.length}`);
  }
  if (filters.dueFilter === 'overdue') {
    clauses.push(`a.status <> 'done' AND a.deadline_date IS NOT NULL AND a.deadline_date < CURRENT_DATE`);
  } else if (filters.dueFilter === 'today') {
    clauses.push(`a.deadline_date = CURRENT_DATE`);
  } else if (filters.dueFilter === 'upcoming') {
    clauses.push(`a.deadline_date IS NOT NULL AND a.deadline_date >= CURRENT_DATE`);
  } else if (filters.dueFilter === 'unscheduled') {
    clauses.push(`a.deadline_date IS NULL`);
  }
  if (filters.startDate) {
    params.push(filters.startDate);
    clauses.push(`a.deadline_date >= $${params.length}::date`);
  }
  if (filters.endDate) {
    params.push(filters.endDate);
    clauses.push(`a.deadline_date <= $${params.length}::date`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    clauses.push(`(a.task_description ILIKE $${params.length} OR a.title ILIKE $${params.length})`);
  }

  const result = await query(
    `${ITEM_SELECT}
     WHERE ${clauses.join(' AND ')}
     ORDER BY
       CASE a.status WHEN 'backlog' THEN 0 WHEN 'doing' THEN 1 WHEN 'review' THEN 2 ELSE 3 END,
       a.position ASC,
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
    `SELECT id, meeting_id, workspace_id, title, task_description, assigned_to, assignee_user_id,
            deadline, deadline_date, priority, status, position, completed_at,
            ai_generated, approval_status, approved_at, approved_by, suggestion_key,
            evidence_segment_ids, evidence_quote, start_ms, depends_on_id, reminder_at,
            created_at, updated_at
     FROM action_items
     WHERE meeting_id = $1 AND approval_status = 'approved'
     ORDER BY position ASC, created_at ASC`,
    [meetingId],
  );
  return result.rows;
}

export async function listSuggestionsAndDraftsForMeeting(meetingId) {
  const result = await query(
    `SELECT a.id, a.meeting_id, a.workspace_id, a.title, a.task_description, a.assigned_to, a.assignee_user_id,
            a.deadline, a.deadline_date, a.priority, a.status, a.ai_generated, a.approval_status, a.suggestion_key,
            a.evidence_segment_ids, a.evidence_quote, a.start_ms, a.created_at, a.updated_at,
            m.title AS meeting_title
     FROM action_items a
     JOIN meetings m ON m.id = a.meeting_id
     WHERE a.meeting_id = $1 AND a.approval_status IN ('suggested', 'draft')
     ORDER BY a.created_at ASC`,
    [meetingId],
  );
  return result.rows;
}

export async function createDraftsFromSuggestions(meetingId, workspaceId) {
  return withTransaction(async (client) => {
    // 1. Promote existing 'suggested' rows cleanly to 'draft'
    await client.query(
      `UPDATE action_items
       SET approval_status = 'draft', updated_at = NOW()
       WHERE meeting_id = $1 AND approval_status = 'suggested'`,
      [meetingId],
    );

    // 2. Backfill from summaries.suggested_action_items idempotently if any aren't already tracked
    const sumRes = await client.query(
      `SELECT suggested_action_items FROM summaries WHERE meeting_id = $1 AND is_current = TRUE`,
      [meetingId],
    );
    const rawSuggestions = sumRes.rows[0]?.suggested_action_items || [];
    if (Array.isArray(rawSuggestions)) {
      for (const raw of rawSuggestions) {
        const desc = String(raw.taskDescription || raw.task || '').trim();
        if (!desc) continue;
        const key = raw.suggestionKey || createHash('sha256').update(desc.toLowerCase().replace(/\s+/g, ' ')).digest('hex').slice(0, 32);
        await client.query(
          `INSERT INTO action_items (
             meeting_id, workspace_id, title, task_description, assigned_to, deadline, deadline_date,
             priority, status, ai_generated, approval_status, suggestion_key,
             evidence_segment_ids, evidence_quote, start_ms
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'backlog', TRUE, 'draft', $9, $10::uuid[], $11, $12)
           ON CONFLICT (meeting_id, suggestion_key) WHERE suggestion_key IS NOT NULL DO NOTHING`,
          [
            meetingId,
            workspaceId,
            deriveTitle(raw.title, desc),
            desc.slice(0, 1000),
            String(raw.assignedTo || 'Not specified').slice(0, 120),
            String(raw.deadline || 'Not specified').slice(0, 120),
            raw.deadlineDate || null,
            String(raw.priority || 'Not specified').slice(0, 40),
            key,
            Array.isArray(raw.evidenceSegmentIds) ? raw.evidenceSegmentIds : [],
            raw.evidenceQuote || null,
            raw.startMs ?? null,
          ],
        );
      }
    }

    const drafts = await client.query(
      `SELECT a.id, a.meeting_id, a.workspace_id, a.title, a.task_description, a.assigned_to, a.assignee_user_id,
              a.deadline, a.deadline_date, a.priority, a.status, a.ai_generated, a.approval_status, a.suggestion_key,
              a.evidence_segment_ids, a.evidence_quote, a.start_ms, a.created_at, a.updated_at,
              m.title AS meeting_title
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.meeting_id = $1 AND a.approval_status IN ('suggested', 'draft')
       ORDER BY a.created_at ASC`,
      [meetingId],
    );
    return drafts.rows;
  });
}

export async function updateDraft(itemId, workspaceId, fields) {
  const result = await query(
    `UPDATE action_items a
     SET title = $1,
         task_description = $2,
         assigned_to = $3,
         assignee_user_id = CASE WHEN $4::boolean THEN $5 ELSE a.assignee_user_id END,
         deadline = $6,
         deadline_date = $7,
         priority = $8,
         approval_status = 'draft',
         updated_at = NOW()
     FROM meetings m
     WHERE a.id = $9
       AND a.meeting_id = m.id
       AND m.workspace_id = $10
       AND a.approval_status IN ('suggested', 'draft')
     RETURNING a.id, a.meeting_id, a.workspace_id, a.title, a.task_description, a.assigned_to, a.assignee_user_id,
               a.deadline, a.deadline_date, a.priority, a.status, a.ai_generated, a.approval_status, a.suggestion_key,
               a.evidence_segment_ids, a.evidence_quote, a.start_ms, a.created_at, a.updated_at`,
    [
      deriveTitle(fields.title, fields.taskDescription),
      fields.taskDescription,
      fields.assignedTo,
      fields.assigneeUserId !== undefined,
      fields.assigneeUserId ?? null,
      fields.deadline,
      fields.deadlineDate,
      fields.priority,
      itemId,
      workspaceId,
    ],
  );
  return result.rows[0] || null;
}

export async function discardDraft(itemId, workspaceId) {
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT a.id, a.ai_generated, a.approval_status
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = $1 AND m.workspace_id = $2 AND a.approval_status IN ('suggested', 'draft')`,
      [itemId, workspaceId],
    );
    const row = existing.rows[0];
    if (!row) return null;

    if (row.ai_generated) {
      await client.query(
        `UPDATE action_items SET approval_status = 'rejected', updated_at = NOW() WHERE id = $1`,
        [itemId],
      );
    } else {
      await client.query(`DELETE FROM action_items WHERE id = $1`, [itemId]);
    }
    return { id: row.id };
  });
}

export async function approveAndPublishDrafts(workspaceId, actorId, { meetingId = null, items = [] }) {
  return withTransaction(async (client) => {
    const posRes = await client.query(
      `SELECT COALESCE(MAX(position), 0)::double precision AS max_pos
       FROM action_items
       WHERE workspace_id = $1 AND approval_status = 'approved' AND status = 'backlog'`,
      [workspaceId],
    );
    let nextPos = Number(posRes.rows[0]?.max_pos || 0) + 1000.0;
    const published = [];

    for (const draft of items) {
      const checkRes = await client.query(
        `SELECT a.id, a.meeting_id, a.approval_status, a.title, a.task_description, a.assigned_to,
                a.assignee_user_id, a.deadline, a.deadline_date, a.priority
         FROM action_items a
         JOIN meetings m ON m.id = a.meeting_id
         WHERE a.id = $1 AND m.workspace_id = $2
           ${meetingId ? 'AND a.meeting_id = $3' : ''}`,
        meetingId ? [draft.id, workspaceId, meetingId] : [draft.id, workspaceId],
      );
      const current = checkRes.rows[0];
      if (!current) continue;

      // Idempotent guard: already approved tasks are preserved cleanly without duplication or status reset
      if (current.approval_status === 'approved') {
        published.push(current);
        continue;
      }

      if (draft.assigneeUserId) {
        const memCheck = await client.query(
          `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
          [workspaceId, draft.assigneeUserId],
        );
        if (!memCheck.rows[0]) {
          const err = new Error('Selected assignee does not belong to this workspace.');
          err.status = 400;
          err.expose = true;
          throw err;
        }
      }

      const nextDesc = String(draft.taskDescription ?? current.task_description).trim().slice(0, 1000);
      const nextTitle = deriveTitle(draft.title ?? current.title, nextDesc);
      const nextAssigned = String(draft.assignedTo ?? current.assigned_to ?? 'Not specified').trim().slice(0, 120) || 'Not specified';
      const nextDeadline = String(draft.deadline ?? current.deadline ?? 'Not specified').trim().slice(0, 120) || 'Not specified';
      const nextDeadlineDate = draft.deadlineDate !== undefined ? (draft.deadlineDate || null) : current.deadline_date;
      const nextPriority = String(draft.priority ?? current.priority ?? 'Not specified').trim().slice(0, 40) || 'Not specified';
      const nextAssigneeUid = draft.assigneeUserId !== undefined ? (draft.assigneeUserId || null) : current.assignee_user_id;

      const updated = await client.query(
        `UPDATE action_items
         SET title = $1,
             task_description = $2,
             assigned_to = $3,
             assignee_user_id = $4,
             deadline = $5,
             deadline_date = $6,
             priority = $7,
             status = 'backlog',
             position = $8,
             approval_status = 'approved',
             approved_by = $9,
             approved_at = NOW(),
             updated_at = NOW()
         WHERE id = $10
         RETURNING id, meeting_id, workspace_id, title, task_description, assigned_to, assignee_user_id,
                   deadline, deadline_date, priority, status, position, completed_at,
                   ai_generated, approval_status, approved_at, approved_by, suggestion_key,
                   evidence_segment_ids, evidence_quote, start_ms, created_at, updated_at`,
        [
          nextTitle,
          nextDesc,
          nextAssigned,
          nextAssigneeUid,
          nextDeadline,
          nextDeadlineDate,
          nextPriority,
          nextPos,
          actorId,
          current.id,
        ],
      );
      nextPos += 1000.0;
      const row = updated.rows[0];
      published.push(row);

      await client.query(
        `INSERT INTO action_item_activities (action_item_id, actor_id, event_type, payload)
         VALUES ($1, $2, 'approved', $3::jsonb)`,
        [row.id, actorId, JSON.stringify({ status: 'backlog' })],
      );
    }

    return published;
  });
}

export async function listAssignees(workspaceId) {
  const result = await query(
    `SELECT DISTINCT a.assigned_to
     FROM action_items a
     JOIN meetings m ON m.id = a.meeting_id
     WHERE m.workspace_id = $1 AND a.approval_status = 'approved'
     ORDER BY a.assigned_to`,
    [workspaceId],
  );
  return result.rows.map((row) => row.assigned_to);
}

export async function createActionItem({
  meetingId,
  workspaceId,
  actorId = null,
  title = '',
  taskDescription,
  assignedTo,
  assigneeUserId = null,
  deadline,
  deadlineDate,
  priority,
  status = 'backlog',
  dependsOnId = null,
  reminderAt = null,
}) {
  return withTransaction(async (client) => {
    const posRes = await client.query(
      `SELECT COALESCE(MAX(position), 0)::double precision AS max_pos
       FROM action_items
       WHERE workspace_id = $1 AND approval_status = 'approved' AND status = $2`,
      [workspaceId, status],
    );
    const nextPos = Number(posRes.rows[0]?.max_pos || 0) + 1000.0;
    const completedAt = status === 'done' ? new Date().toISOString() : null;

    const result = await client.query(
      `INSERT INTO action_items (
         meeting_id, workspace_id, title, task_description, assigned_to, assignee_user_id,
         deadline, deadline_date, priority, status, position, completed_at,
         ai_generated, approval_status, approved_by, approved_at, depends_on_id, reminder_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE, 'approved', $13, NOW(), $14, $15)
       RETURNING id, meeting_id, workspace_id, title, task_description, assigned_to, assignee_user_id,
                 deadline, deadline_date, priority, status, position, completed_at,
                 ai_generated, approval_status, approved_at, approved_by,
                 depends_on_id, reminder_at, created_at, updated_at`,
      [
        meetingId,
        workspaceId,
        deriveTitle(title, taskDescription),
        taskDescription,
        assignedTo,
        assigneeUserId,
        deadline,
        deadlineDate,
        priority,
        status,
        nextPos,
        completedAt,
        actorId,
        dependsOnId,
        reminderAt,
      ],
    );
    return result.rows[0];
  });
}

export async function updateActionItem(itemId, workspaceId, fields) {
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT a.id, a.status, a.completed_at
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = $1 AND m.workspace_id = $2`,
      [itemId, workspaceId],
    );
    if (!existing.rows[0]) return null;

    const prevStatus = existing.rows[0].status;
    const nextStatus = fields.status || prevStatus;
    let nextCompletedExpr = existing.rows[0].completed_at;
    if (nextStatus === 'done' && prevStatus !== 'done') {
      nextCompletedExpr = new Date().toISOString();
    } else if (nextStatus !== 'done') {
      nextCompletedExpr = null;
    }

    const result = await client.query(
      `UPDATE action_items a
       SET title = $1,
           task_description = $2,
           assigned_to = $3,
           assignee_user_id = CASE WHEN $4::boolean THEN $5 ELSE a.assignee_user_id END,
           deadline = $6,
           deadline_date = $7,
           priority = $8,
           status = $9,
           position = COALESCE($10, a.position),
           completed_at = $11,
           depends_on_id = CASE WHEN $12::boolean THEN $13 ELSE a.depends_on_id END,
           reminder_at = CASE WHEN $14::boolean THEN $15 ELSE a.reminder_at END,
           updated_at = NOW()
       FROM meetings m
       WHERE a.id = $16 AND a.meeting_id = m.id AND m.workspace_id = $17
       RETURNING a.id, a.meeting_id, a.workspace_id, a.title, a.task_description, a.assigned_to, a.assignee_user_id,
                 a.deadline, a.deadline_date, a.priority, a.status, a.position, a.completed_at,
                 a.ai_generated, a.approval_status, a.approved_at, a.approved_by,
                 a.evidence_segment_ids, a.evidence_quote, a.start_ms,
                 a.depends_on_id, a.reminder_at, a.created_at, a.updated_at`,
      [
        deriveTitle(fields.title, fields.taskDescription),
        fields.taskDescription,
        fields.assignedTo,
        fields.assigneeUserId !== undefined,
        fields.assigneeUserId ?? null,
        fields.deadline,
        fields.deadlineDate,
        fields.priority,
        nextStatus,
        fields.position ?? null,
        nextCompletedExpr,
        fields.dependsOnId !== undefined,
        fields.dependsOnId ?? null,
        fields.reminderAt !== undefined,
        fields.reminderAt ?? null,
        itemId,
        workspaceId,
      ],
    );
    return result.rows[0] || null;
  });
}

export async function moveActionItem(itemId, workspaceId, actorId, { status, position = null }) {
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT a.id, a.status, a.position
       FROM action_items a
       JOIN meetings m ON m.id = a.meeting_id
       WHERE a.id = $1 AND m.workspace_id = $2 AND a.approval_status = 'approved'`,
      [itemId, workspaceId],
    );
    if (!existing.rows[0]) return null;

    let nextPos = position;
    if (nextPos === null || nextPos === undefined || Number.isNaN(Number(nextPos))) {
      const posRes = await client.query(
        `SELECT COALESCE(MAX(position), 0)::double precision AS max_pos
         FROM action_items
         WHERE workspace_id = $1 AND approval_status = 'approved' AND status = $2 AND id <> $3`,
        [workspaceId, status, itemId],
      );
      nextPos = Number(posRes.rows[0]?.max_pos || 0) + 1000.0;
    }

    const updated = await client.query(
      `UPDATE action_items
       SET status = $1,
           position = $2,
           completed_at = CASE WHEN $1::varchar = 'done' THEN COALESCE(completed_at, NOW()) ELSE NULL END,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, meeting_id, workspace_id, title, task_description, assigned_to, assignee_user_id,
                 deadline, deadline_date, priority, status, position, completed_at,
                 ai_generated, approval_status, approved_at, approved_by,
                 evidence_segment_ids, evidence_quote, start_ms, created_at, updated_at`,
      [status, Number(nextPos), itemId],
    );

    if (actorId) {
      await client.query(
        `INSERT INTO action_item_activities (action_item_id, actor_id, event_type, payload)
         VALUES ($1, $2, 'moved', $3::jsonb)`,
        [itemId, actorId, JSON.stringify({ from: existing.rows[0].status, to: status, position: Number(nextPos) })],
      );
    }

    return updated.rows[0];
  });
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
