import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as evaluationController from '../controllers/evaluationController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);

router.get('/runs', asyncHandler(evaluationController.listRuns));
router.post('/runs', requireRole('Admin'), asyncHandler(evaluationController.startRun));
router.get('/runs/:id', validateUuidParams('id'), asyncHandler(evaluationController.getRun));
router.get('/runs/:id/export', validateUuidParams('id'), asyncHandler(evaluationController.exportRun));
router.get('/experiments', asyncHandler(evaluationController.listExperiments));

export default router;
