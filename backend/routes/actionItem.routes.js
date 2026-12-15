import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import * as actionItemController from '../controllers/actionItemController.js';

const router = Router();

router.use(requireAuth);
router.get('/export', asyncHandler(actionItemController.exportActionItems));
router.get('/', asyncHandler(actionItemController.listActionItems));
router.post('/', asyncHandler(actionItemController.createActionItem));
router.put('/:id', asyncHandler(actionItemController.updateActionItem));
router.delete('/:id', asyncHandler(actionItemController.removeActionItem));

export default router;
