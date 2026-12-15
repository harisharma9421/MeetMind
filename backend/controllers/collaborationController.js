import * as collaborationModel from '../models/collaborationModel.js';
import * as meetingModel from '../models/meetingModel.js';
import * as actionItemModel from '../models/actionItemModel.js';
import * as userModel from '../models/userModel.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';
import { cleanEmail, cleanText } from '../utils/validators.js';

export async function listNotifications(req, res) {
  const notifications = await collaborationModel.listNotifications(req.user.id, req.workspace?.id || null);
  res.json({ notifications: mapRows(notifications) });
}

export async function markNotificationRead(req, res) {
  const updated = await collaborationModel.markNotificationRead(req.params.id, req.user.id);
  if (!updated) throw httpError(404, 'Notification not found.');
  res.json({ notification: toCamel(updated) });
}

export async function markAllNotificationsRead(req, res) {
  await collaborationModel.markAllNotificationsRead(req.user.id, req.workspace?.id || null);
  res.json({ message: 'All notifications marked as read.' });
}

export async function listMeetingComments(req, res) {
  const meeting = await meetingModel.findAccessible(req.params.id, req.workspace.id, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const comments = await collaborationModel.listComments({
    workspaceId: meeting.workspace_id,
    meetingId: meeting.id,
  });
  res.json({ comments: mapRows(comments) });
}

export async function createMeetingComment(req, res) {
  const meeting = await meetingModel.findAccessible(req.params.id, req.workspace.id, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const body = cleanText(req.body.body, { min: 1, max: 2000, label: 'Comment' });
  const comment = await collaborationModel.createComment({
    workspaceId: meeting.workspace_id,
    meetingId: meeting.id,
    authorId: req.user.id,
    body,
  });
  res.status(201).json({ comment: toCamel(comment) });
}

export async function listActionItemComments(req, res) {
  const item = await actionItemModel.findInWorkspace(req.params.id, req.workspace.id);
  if (!item) throw httpError(404, 'Action item not found.');
  const comments = await collaborationModel.listComments({
    workspaceId: req.workspace.id,
    actionItemId: item.id,
  });
  res.json({ comments: mapRows(comments) });
}

export async function createActionItemComment(req, res) {
  const item = await actionItemModel.findInWorkspace(req.params.id, req.workspace.id);
  if (!item) throw httpError(404, 'Action item not found.');
  const body = cleanText(req.body.body, { min: 1, max: 2000, label: 'Comment' });
  const comment = await collaborationModel.createComment({
    workspaceId: req.workspace.id,
    actionItemId: item.id,
    authorId: req.user.id,
    body,
  });
  res.status(201).json({ comment: toCamel(comment) });
}

export async function listMeetingShares(req, res) {
  const meeting = await meetingModel.findAccessible(req.params.id, req.workspace.id, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const shares = await collaborationModel.listMeetingShares(meeting.id);
  res.json({ shares: mapRows(shares) });
}

export async function shareMeeting(req, res) {
  const meeting = await meetingModel.findAccessible(req.params.id, req.workspace.id, req.user.id);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  const email = cleanEmail(req.body.email);
  const permission = req.body.permission === 'edit' ? 'edit' : 'view';
  const target = await userModel.findUserByEmail(email);
  if (!target) throw httpError(404, 'No MeetMind user exists with that email.');

  const share = await collaborationModel.shareMeeting({
    meetingId: meeting.id,
    sharedWithUserId: target.id,
    permission,
    createdBy: req.user.id,
  });

  await collaborationModel.createNotification({
    userId: target.id,
    workspaceId: meeting.workspace_id,
    type: 'meeting.shared',
    title: `Meeting shared: ${meeting.title}`,
    body: `Granted ${permission} access.`,
    link: `/meeting/${meeting.id}`,
  });

  await collaborationModel.recordAudit({
    workspaceId: meeting.workspace_id,
    actorId: req.user.id,
    action: 'meeting.shared',
    resourceType: 'meeting',
    resourceId: meeting.id,
    metadata: { sharedWith: email, permission },
    ipAddress: req.ip,
  });

  res.status(201).json({ share: toCamel(share) });
}
