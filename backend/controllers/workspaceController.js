import * as workspaceModel from '../models/workspaceModel.js';
import * as userModel from '../models/userModel.js';
import { createNotification, listAuditLogs, recordAudit } from '../models/collaborationModel.js';
import { getSmtpStatus, sendWorkspaceInviteEmail } from '../services/emailService.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';
import { cleanEmail, cleanText } from '../utils/validators.js';

const INVITABLE_ROLES = new Set(['Admin', 'Member', 'Viewer']);
const ALL_ROLES = new Set(['Owner', 'Admin', 'Member', 'Viewer']);

export async function listWorkspaces(req, res) {
  const rows = await workspaceModel.listUserWorkspaces(req.user.id);
  res.json({ workspaces: mapRows(rows) });
}

export async function createWorkspace(req, res) {
  const name = cleanText(req.body.name, { min: 2, max: 120, label: 'Workspace name' });
  const workspace = await workspaceModel.createWorkspace({
    name,
    ownerId: req.user.id,
    retentionDays: Number(req.body.retentionDays) || 90,
    requireConsentDefault: req.body.requireConsentDefault !== false,
  });
  await recordAudit({
    workspaceId: workspace.id,
    actorId: req.user.id,
    action: 'workspace.created',
    resourceType: 'workspace',
    resourceId: workspace.id,
    metadata: { name },
    ipAddress: req.ip,
  });
  res.status(201).json({ workspace: { ...toCamel(workspace), role: 'Owner' } });
}

export async function updateWorkspace(req, res) {
  const name = req.body.name !== undefined
    ? cleanText(req.body.name, { min: 2, max: 120, label: 'Workspace name' })
    : undefined;
  let retentionDays;
  if (req.body.retentionDays !== undefined) {
    retentionDays = Number(req.body.retentionDays);
    if (!Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 3650) {
      throw httpError(400, 'Retention days must be between 7 and 3650.');
    }
  }
  const requireConsentDefault = req.body.requireConsentDefault !== undefined
    ? Boolean(req.body.requireConsentDefault)
    : undefined;

  const updated = await workspaceModel.updateWorkspace(req.workspace.id, {
    name,
    retentionDays,
    requireConsentDefault,
  });
  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'workspace.updated',
    resourceType: 'workspace',
    resourceId: req.workspace.id,
    metadata: { name, retentionDays, requireConsentDefault },
    ipAddress: req.ip,
  });
  res.json({ workspace: toCamel(updated) });
}

export async function deleteWorkspace(req, res) {
  const all = await workspaceModel.listUserWorkspaces(req.user.id);
  if (all.length <= 1) {
    throw httpError(400, 'You cannot delete your only remaining workspace.');
  }
  const removed = await workspaceModel.deleteWorkspace(req.workspace.id);
  if (!removed) throw httpError(404, 'Workspace not found.');
  res.json({ message: 'Workspace deleted.' });
}

export async function listMembers(req, res) {
  const [members, invitations] = await Promise.all([
    workspaceModel.listMembers(req.workspace.id),
    workspaceModel.listInvitations(req.workspace.id),
  ]);
  res.json({
    members: mapRows(members),
    invitations: mapRows(invitations),
    smtp: getSmtpStatus(),
  });
}

export async function inviteMember(req, res) {
  const email = cleanEmail(req.body.email);
  const role = String(req.body.role || 'Member').trim();
  if (!INVITABLE_ROLES.has(role)) {
    throw httpError(400, 'Role must be Admin, Member, or Viewer.');
  }

  const alreadyMember = await workspaceModel.isMemberByEmail(req.workspace.id, email);
  if (alreadyMember) {
    throw httpError(409, `${email} is already an active member of this workspace.`);
  }

  const [existingUser, inviter] = await Promise.all([
    userModel.findUserByEmail(email),
    userModel.findUserById(req.user.id),
  ]);
  const { invitation, token } = await workspaceModel.createInvitation({
    workspaceId: req.workspace.id,
    email,
    role,
    invitedBy: req.user.id,
  });

  const emailDelivery = await sendWorkspaceInviteEmail({
    toEmail: email,
    workspaceName: req.workspace.name,
    inviterName: inviter?.name || req.user.name || 'Workspace Admin',
    role,
    inviteToken: token,
    expiresAt: invitation.expires_at,
  });

  if (existingUser) {
    await createNotification({
      userId: existingUser.id,
      workspaceId: req.workspace.id,
      type: 'workspace.invitation',
      title: `Invited to ${req.workspace.name}`,
      body: `You were invited as ${role}. Use token ${token.slice(0, 12)}... or open the invite link to join.`,
      link: `/team?invite=${token}`,
    });
  }

  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'member.invited',
    resourceType: 'invitation',
    resourceId: invitation.id,
    metadata: { email, role, emailSent: emailDelivery.sent },
    ipAddress: req.ip,
  });

  res.status(201).json({
    invitation: toCamel(invitation),
    inviteToken: token,
    inviteUrl: emailDelivery.acceptUrl,
    emailDelivery,
  });
}

export async function resendInvitation(req, res) {
  const refreshed = await workspaceModel.refreshInvitationToken(req.params.invitationId, req.workspace.id);
  if (!refreshed) {
    throw httpError(404, 'Pending invitation not found.');
  }
  const { invitation, token } = refreshed;
  const inviter = await userModel.findUserById(req.user.id);
  const emailDelivery = await sendWorkspaceInviteEmail({
    toEmail: invitation.email,
    workspaceName: req.workspace.name,
    inviterName: inviter?.name || req.user.name || 'Workspace Admin',
    role: invitation.role,
    inviteToken: token,
    expiresAt: invitation.expires_at,
  });

  const existingUser = await userModel.findUserByEmail(invitation.email);
  if (existingUser) {
    await createNotification({
      userId: existingUser.id,
      workspaceId: req.workspace.id,
      type: 'workspace.invitation',
      title: `Reminder: Invited to ${req.workspace.name}`,
      body: `Your invite token was refreshed for role ${invitation.role}.`,
      link: `/team?invite=${token}`,
    });
  }

  res.json({
    invitation: toCamel(invitation),
    inviteToken: token,
    inviteUrl: emailDelivery.acceptUrl,
    emailDelivery,
  });
}

export async function revokeInvitation(req, res) {
  const deleted = await workspaceModel.deleteInvitation(req.params.invitationId, req.workspace.id);
  if (!deleted) {
    throw httpError(404, 'Pending invitation not found.');
  }
  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'member.invitation_revoked',
    resourceType: 'invitation',
    resourceId: deleted.id,
    metadata: { email: deleted.email },
    ipAddress: req.ip,
  });
  res.json({ message: 'Invitation revoked.' });
}

export async function acceptInvitation(req, res) {
  const token = cleanText(req.body.token, { min: 10, max: 500, label: 'Invitation token' });
  const profile = await userModel.findUserById(req.user.id);
  if (!profile) throw httpError(401, 'Sign in to continue.');

  const result = await workspaceModel.acceptInvitation(token, profile);
  if (result.status === 'invalid') {
    throw httpError(400, 'This invitation token is invalid or has expired.');
  }
  if (result.status === 'email_mismatch') {
    throw httpError(
      403,
      `This invitation was issued to ${result.invitedEmail}. Sign in with that exact email address to accept it.`,
    );
  }

  await recordAudit({
    workspaceId: result.workspaceId,
    actorId: req.user.id,
    action: 'member.joined',
    resourceType: 'workspace_member',
    resourceId: req.user.id,
    metadata: { role: result.role },
    ipAddress: req.ip,
  });
  res.json({
    message: `Joined "${result.workspaceName}" as ${result.role}.`,
    workspaceId: result.workspaceId,
    workspaceName: result.workspaceName,
    role: result.role,
  });
}

export async function updateMemberRole(req, res) {
  const role = String(req.body.role || '').trim();
  if (!ALL_ROLES.has(role)) {
    throw httpError(400, 'Role must be Owner, Admin, Member, or Viewer.');
  }
  if (role === 'Owner' && req.workspace.role !== 'Owner') {
    throw httpError(403, 'Only an Owner can assign the Owner role.');
  }
  if (req.params.userId === req.user.id && req.workspace.role === 'Owner' && role !== 'Owner') {
    throw httpError(400, 'Transfer ownership before stepping down as Owner.');
  }
  const updated = await workspaceModel.updateMemberRole(req.workspace.id, req.params.userId, role);
  if (!updated) throw httpError(404, 'Workspace member not found.');

  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'member.role_updated',
    resourceType: 'workspace_member',
    resourceId: req.params.userId,
    metadata: { role },
    ipAddress: req.ip,
  });
  res.json({ member: toCamel(updated) });
}

export async function removeMember(req, res) {
  if (req.params.userId === req.user.id) {
    throw httpError(400, 'You cannot remove yourself from the workspace.');
  }
  const removed = await workspaceModel.removeMember(req.workspace.id, req.params.userId);
  if (!removed) throw httpError(404, 'Member not found or cannot remove workspace Owner.');

  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'member.removed',
    resourceType: 'workspace_member',
    resourceId: req.params.userId,
    ipAddress: req.ip,
  });
  res.json({ message: 'Member removed from workspace.' });
}

export async function listTeams(req, res) {
  const teams = await workspaceModel.listTeams(req.workspace.id);
  res.json({ teams: mapRows(teams) });
}

export async function createTeam(req, res) {
  const name = cleanText(req.body.name, { min: 2, max: 120, label: 'Team name' });
  const description = String(req.body.description || '').trim().slice(0, 500);
  const team = await workspaceModel.createTeam({ workspaceId: req.workspace.id, name, description });
  res.status(201).json({ team: toCamel(team) });
}

export async function addTeamMember(req, res) {
  const added = await workspaceModel.addTeamMember(req.params.teamId, req.workspace.id, req.body.userId);
  if (!added) throw httpError(404, 'Team or workspace member not found.');
  res.status(201).json({ teamMember: toCamel(added) });
}

export async function listProjects(req, res) {
  const projects = await workspaceModel.listProjects(req.workspace.id);
  res.json({ projects: mapRows(projects) });
}

export async function createProject(req, res) {
  const name = cleanText(req.body.name, { min: 2, max: 140, label: 'Project name' });
  const description = String(req.body.description || '').trim().slice(0, 1000);
  const project = await workspaceModel.createProject({
    workspaceId: req.workspace.id,
    name,
    description,
    createdBy: req.user.id,
  });
  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'project.created',
    resourceType: 'project',
    resourceId: project.id,
    metadata: { name },
    ipAddress: req.ip,
  });
  res.status(201).json({ project: toCamel(project) });
}

export async function updateProject(req, res) {
  const name = req.body.name !== undefined ? cleanText(req.body.name, { min: 2, max: 140, label: 'Project name' }) : undefined;
  const description = req.body.description !== undefined ? String(req.body.description || '').trim().slice(0, 1000) : undefined;
  let status;
  if (req.body.status !== undefined) {
    status = String(req.body.status).trim();
    if (!['active', 'archived'].includes(status)) throw httpError(400, 'Status must be active or archived.');
  }
  const updated = await workspaceModel.updateProject(req.params.projectId, req.workspace.id, { name, description, status });
  if (!updated) throw httpError(404, 'Project not found.');
  res.json({ project: toCamel(updated) });
}

export async function getAuditLogs(req, res) {
  const logs = await listAuditLogs(req.workspace.id, Math.min(Number(req.query.limit) || 100, 250));
  res.json({ auditLogs: mapRows(logs) });
}
