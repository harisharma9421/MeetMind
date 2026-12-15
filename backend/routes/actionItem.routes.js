import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as actionItemController from '../controllers/actionItemController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);
router.get('/export', asyncHandler(actionItemController.exportActionItems));
router.get('/', asyncHandler(actionItemController.listActionItems));
router.post('/', requireRole('Member'), asyncHandler(actionItemController.createActionItem));
router.put('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(actionItemController.updateActionItem));
router.delete('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(actionItemController.removeActionItem));

export default router;
