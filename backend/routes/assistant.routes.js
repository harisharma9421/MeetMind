import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as assistantController from '../controllers/assistantController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);
router.get('/conversations', asyncHandler(assistantController.listConversations));
router.get('/conversations/:id', validateUuidParams('id'), asyncHandler(assistantController.getConversation));
router.post('/chat', asyncHandler(assistantController.chat));

export default router;
