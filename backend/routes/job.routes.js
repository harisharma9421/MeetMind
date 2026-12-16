import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import * as jobController from '../controllers/jobController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);

router.get('/', asyncHandler(jobController.listWorkspaceJobs));
router.get('/:jobId', validateUuidParams('jobId'), asyncHandler(jobController.getJob));
router.get('/:jobId/events', validateUuidParams('jobId'), asyncHandler(jobController.streamJobEvents));
router.post('/:jobId/cancel', validateUuidParams('jobId'), requireRole('Member'), asyncHandler(jobController.cancelJob));
router.post('/:jobId/retry', validateUuidParams('jobId'), requireRole('Member'), asyncHandler(jobController.retryJob));
router.post('/:jobId/resume', validateUuidParams('jobId'), requireRole('Member'), asyncHandler(jobController.retryJob));

export default router;
