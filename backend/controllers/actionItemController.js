import * as actionItemModel from '../models/actionItemModel.js';
import * as meetingModel from '../models/meetingModel.js';
import * as workspaceModel from '../models/workspaceModel.js';
import { isUuid } from '../middleware/rbac.js';
import { recordAudit } from '../models/collaborationModel.js';
import { buildActionItemCsv } from '../services/reportService.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';
import { cleanStatus, cleanText, optionalDate } from '../utils/validators.js';

const NOT_SPECIFIED = 'Not specified';

function readItem(body, { partialStatus } = {}) {
  const titleRaw = body.title !== undefined ? String(body.title ?? '').trim().slice(0, 240) : '';
  const descRaw = body.taskDescription !== undefined ? body.taskDescription : body.description;
  const fallbackDesc = descRaw !== undefined && String(descRaw).trim() ? descRaw : titleRaw;
  const taskDescription = cleanText(fallbackDesc, { max: 1000, label: 'Task' });

  return {
    title: titleRaw || taskDescription.slice(0, 160),
    taskDescription,
    assignedTo: cleanText(body.assignedTo || NOT_SPECIFIED, { max: 120, label: 'Assigned person' }),
    assigneeUserId: body.assigneeUserId !== undefined ? (body.assigneeUserId || null) : undefined,
    deadline: cleanText(body.deadline || NOT_SPECIFIED, { max: 120, label: 'Deadline' }),
    deadlineDate: optionalDate(body.deadlineDate),
    priority: cleanText(body.priority || NOT_SPECIFIED, { max: 40, label: 'Priority' }),
    status: partialStatus ? cleanStatus(body.status || 'backlog') : (body.status ? cleanStatus(body.status) : 'backlog'),
    position: body.position !== undefined && body.position !== null ? Number(body.position) : undefined,
    dependsOnId: body.dependsOnId !== undefined ? (body.dependsOnId || null) : undefined,
    reminderAt: body.reminderAt !== undefined ? (body.reminderAt || null) : undefined,
  };
}

export async function listActionItems(req, res) {
  const status = String(req.query.status ?? '').trim();
  const normalizedStatus = status ? cleanStatus(status) : null;
  const meetingId = String(req.query.meetingId ?? '').trim() || null;
  const projectId = String(req.query.projectId ?? '').trim() || null;
  if (meetingId && !isUuid(meetingId)) throw httpError(400, 'Invalid meetingId.');
  if (projectId && !isUuid(projectId)) throw httpError(400, 'Invalid projectId.');

  const dueFilter = ['overdue', 'today', 'upcoming', 'unscheduled'].includes(req.query.due)
    ? req.query.due
    : null;
  const startDate = optionalDate(req.query.startDate);
  const endDate = optionalDate(req.query.endDate);

  const items = await actionItemModel.listActionItems(req.workspace.id, {
    meetingId,
    projectId,
    status: normalizedStatus,
    priority: String(req.query.priority ?? '').trim() || null,
    assignee: String(req.query.assignee ?? '').trim() || null,
    dueFilter,
    startDate,
    endDate,
    search: String(req.query.search ?? '').trim().slice(0, 120) || null,
  });
  const [assignees, members] = await Promise.all([
    actionItemModel.listAssignees(req.workspace.id),
    workspaceModel.listMembers(req.workspace.id),
  ]);
  res.json({ actionItems: mapRows(items), assignees, members: mapRows(members) });
}

export async function createActionItem(req, res) {
  if (!isUuid(req.body.meetingId)) throw httpError(400, 'Invalid meeting identifier.');
  const meeting = await meetingModel.findAccessible(req.body.meetingId, req.workspace.id, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const fields = readItem(req.body);
  const item = await actionItemModel.createActionItem({
    meetingId: meeting.id,
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    ...fields,
  });
  res.status(201).json({ actionItem: toCamel(item) });
}

export async function updateActionItem(req, res) {
  const fields = readItem(req.body, { partialStatus: true });
  const item = await actionItemModel.updateActionItem(req.params.id, req.workspace.id, fields);
  if (!item) throw httpError(404, 'Action item not found.');
  res.json({ actionItem: toCamel(item) });
}

export async function moveActionItem(req, res) {
  const status = cleanStatus(req.body?.status);
  const position = req.body?.position !== undefined && req.body?.position !== null
    ? Number(req.body.position)
    : null;
  if (position !== null && !Number.isFinite(position)) {
    throw httpError(400, 'Position must be a valid number.');
  }
  const moved = await actionItemModel.moveActionItem(req.params.id, req.workspace.id, req.user.id, {
    status,
    position,
  });
  if (!moved) throw httpError(404, 'Published action item not found.');
  res.json({ actionItem: toCamel(moved) });
}

export async function removeActionItem(req, res) {
  const removed = await actionItemModel.deleteActionItem(req.params.id, req.workspace.id);
  if (!removed) throw httpError(404, 'Action item not found.');
  res.json({ message: 'Action item deleted.' });
}

export async function updateDraft(req, res) {
  const fields = readItem(req.body);
  const draft = await actionItemModel.updateDraft(req.params.id, req.workspace.id, fields);
  if (!draft) throw httpError(404, 'Task draft not found or already published.');
  res.json({ draft: toCamel(draft) });
}

export async function discardDraft(req, res) {
  const discarded = await actionItemModel.discardDraft(req.params.id, req.workspace.id);
  if (!discarded) throw httpError(404, 'Task draft not found.');
  res.json({ message: 'Draft discarded.', id: discarded.id });
}

export async function approveDrafts(req, res) {
  const meetingId = req.body?.meetingId ? String(req.body.meetingId).trim() : null;
  if (meetingId && !isUuid(meetingId)) throw httpError(400, 'Invalid meeting identifier.');

  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!rawItems.length) throw httpError(400, 'Select at least one task to approve and publish.');

  const normalized = rawItems.map((entry) => {
    if (!isUuid(entry?.id)) throw httpError(400, 'Invalid task draft identifier.');
    const parsed = readItem({
      title: entry.title,
      taskDescription: entry.taskDescription,
      assignedTo: entry.assignedTo,
      assigneeUserId: entry.assigneeUserId,
      deadline: entry.deadline || (entry.deadlineDate ? entry.deadlineDate : NOT_SPECIFIED),
      deadlineDate: entry.deadlineDate,
      priority: entry.priority,
    });
    return { id: entry.id, ...parsed };
  });

  const published = await actionItemModel.approveAndPublishDrafts(req.workspace.id, req.user.id, {
    meetingId,
    items: normalized,
  });

  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'action_items.approved',
    resourceType: 'meeting',
    resourceId: meetingId || req.workspace.id,
    metadata: { count: published.length },
    ipAddress: req.ip,
  });

  res.json({
    message: `Published ${published.length} task${published.length === 1 ? '' : 's'} to Backlog.`,
    publishedCount: published.length,
    actionItems: mapRows(published),
  });
}

export async function exportActionItems(req, res) {
  const status = String(req.query.status ?? '').trim();
  const normalizedStatus = status ? cleanStatus(status) : null;
  const items = await actionItemModel.listActionItems(req.workspace.id, {
    meetingId: String(req.query.meetingId ?? '').trim() || null,
    status: normalizedStatus,
    assignee: String(req.query.assignee ?? '').trim() || null,
    search: null,
  });
  const csv = buildActionItemCsv(mapRows(items));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meetmind-action-items.csv"');
  res.send(csv);
}
