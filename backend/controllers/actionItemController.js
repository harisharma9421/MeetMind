import * as actionItemModel from '../models/actionItemModel.js';
import * as meetingModel from '../models/meetingModel.js';
import { buildActionItemCsv } from '../services/reportService.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';
import { cleanStatus, cleanText, optionalDate } from '../utils/validators.js';

const NOT_SPECIFIED = 'Not specified';

function readItem(body, { partialStatus } = {}) {
  return {
    taskDescription: cleanText(body.taskDescription, { max: 1000, label: 'Task' }),
    assignedTo: cleanText(body.assignedTo || NOT_SPECIFIED, { max: 120, label: 'Assigned person' }),
    deadline: cleanText(body.deadline || NOT_SPECIFIED, { max: 120, label: 'Deadline' }),
    deadlineDate: optionalDate(body.deadlineDate),
    priority: cleanText(body.priority || NOT_SPECIFIED, { max: 40, label: 'Priority' }),
    status: partialStatus ? cleanStatus(body.status || 'Pending') : 'Pending',
  };
}

export async function listActionItems(req, res) {
  const status = String(req.query.status ?? '').trim();
  if (status) cleanStatus(status);
  const items = await actionItemModel.listActionItems(req.user.id, {
    meetingId: String(req.query.meetingId ?? '').trim() || null,
    status: status || null,
    assignee: String(req.query.assignee ?? '').trim() || null,
    search: String(req.query.search ?? '').trim().slice(0, 120) || null,
  });
  const assignees = await actionItemModel.listAssignees(req.user.id);
  res.json({ actionItems: mapRows(items), assignees });
}

export async function createActionItem(req, res) {
  const meeting = await meetingModel.findOwned(req.body.meetingId, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const fields = readItem(req.body);
  const item = await actionItemModel.createActionItem({ meetingId: meeting.id, ...fields });
  res.status(201).json({ actionItem: toCamel(item) });
}

export async function updateActionItem(req, res) {
  const fields = readItem(req.body, { partialStatus: true });
  const item = await actionItemModel.updateActionItem(req.params.id, req.user.id, fields);
  if (!item) throw httpError(404, 'Action item not found.');
  res.json({ actionItem: toCamel(item) });
}

export async function removeActionItem(req, res) {
  const removed = await actionItemModel.deleteActionItem(req.params.id, req.user.id);
  if (!removed) throw httpError(404, 'Action item not found.');
  res.json({ message: 'Action item deleted.' });
}

export async function exportActionItems(req, res) {
  const status = String(req.query.status ?? '').trim();
  if (status) cleanStatus(status);
  const items = await actionItemModel.listActionItems(req.user.id, {
    meetingId: String(req.query.meetingId ?? '').trim() || null,
    status: status || null,
    assignee: String(req.query.assignee ?? '').trim() || null,
    search: null,
  });
  const csv = buildActionItemCsv(mapRows(items));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meetmind-action-items.csv"');
  res.send(csv);
}
