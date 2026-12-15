import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import * as assistantController from '../controllers/assistantController.js';

const router = Router();

router.use(requireAuth);
router.get('/conversations', asyncHandler(assistantController.listConversations));
router.get('/conversations/:id', asyncHandler(assistantController.getConversation));
router.post('/chat', asyncHandler(assistantController.chat));

export default router;
