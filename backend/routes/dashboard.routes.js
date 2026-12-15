import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import * as dashboardController from '../controllers/dashboardController.js';

const router = Router();

router.use(requireAuth);
router.get('/dashboard', asyncHandler(dashboardController.dashboard));
router.get('/system/status', asyncHandler(dashboardController.systemStatus));

export default router;
