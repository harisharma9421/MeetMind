import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { resolveWorkspaceContext } from '../middleware/rbac.js';
import * as evaluationController from '../controllers/evaluationController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);

router.get('/', asyncHandler(evaluationController.listDatasets));

export default router;
