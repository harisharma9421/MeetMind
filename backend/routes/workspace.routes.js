import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as workspaceController from '../controllers/workspaceController.js';

const router = Router();

router.use(requireAuth);

router.get('/', asyncHandler(workspaceController.listWorkspaces));
router.post('/', asyncHandler(workspaceController.createWorkspace));
router.post('/invitations/accept', asyncHandler(workspaceController.acceptInvitation));

router.get('/current/members', resolveWorkspaceContext, asyncHandler(workspaceController.listMembers));
router.post('/current/invitations', resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.inviteMember));
router.post('/current/invitations/:invitationId/resend', validateUuidParams('invitationId'), resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.resendInvitation));
router.delete('/current/invitations/:invitationId', validateUuidParams('invitationId'), resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.revokeInvitation));
router.patch('/current/members/:userId', validateUuidParams('userId'), resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.updateMemberRole));
router.delete('/current/members/:userId', validateUuidParams('userId'), resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.removeMember));

router.put('/current', resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.updateWorkspace));
router.delete('/current', resolveWorkspaceContext, requireRole('Owner'), asyncHandler(workspaceController.deleteWorkspace));

router.get('/current/teams', resolveWorkspaceContext, asyncHandler(workspaceController.listTeams));
router.post('/current/teams', resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.createTeam));
router.post('/current/teams/:teamId/members', validateUuidParams('teamId'), resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.addTeamMember));

router.get('/current/projects', resolveWorkspaceContext, asyncHandler(workspaceController.listProjects));
router.post('/current/projects', resolveWorkspaceContext, requireRole('Member'), asyncHandler(workspaceController.createProject));
router.put('/current/projects/:projectId', validateUuidParams('projectId'), resolveWorkspaceContext, requireRole('Member'), asyncHandler(workspaceController.updateProject));

router.get('/current/audit-logs', resolveWorkspaceContext, requireRole('Admin'), asyncHandler(workspaceController.getAuditLogs));

export default router;
