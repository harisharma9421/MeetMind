import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as collaborationController from '../controllers/collaborationController.js';

const router = Router();

router.use(requireAuth);

router.get('/notifications', resolveWorkspaceContext, asyncHandler(collaborationController.listNotifications));
router.post('/notifications/:id/read', validateUuidParams('id'), asyncHandler(collaborationController.markNotificationRead));
router.post('/notifications/read-all', resolveWorkspaceContext, asyncHandler(collaborationController.markAllNotificationsRead));

router.get('/meetings/:id/comments', validateUuidParams('id'), resolveWorkspaceContext, asyncHandler(collaborationController.listMeetingComments));
router.post('/meetings/:id/comments', validateUuidParams('id'), resolveWorkspaceContext, requireRole('Member'), asyncHandler(collaborationController.createMeetingComment));
router.get('/meetings/:id/shares', validateUuidParams('id'), resolveWorkspaceContext, asyncHandler(collaborationController.listMeetingShares));
router.post('/meetings/:id/shares', validateUuidParams('id'), resolveWorkspaceContext, requireRole('Member'), asyncHandler(collaborationController.shareMeeting));

router.get('/action-items/:id/comments', validateUuidParams('id'), resolveWorkspaceContext, asyncHandler(collaborationController.listActionItemComments));
router.post('/action-items/:id/comments', validateUuidParams('id'), resolveWorkspaceContext, requireRole('Member'), asyncHandler(collaborationController.createActionItemComment));

export default router;
