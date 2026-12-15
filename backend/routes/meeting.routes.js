import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import * as meetingController from '../controllers/meetingController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);
router.post('/', requireRole('Member'), asyncHandler(meetingController.createMeeting));
router.get('/', asyncHandler(meetingController.listMeetings));
router.get('/:id/transcript', validateUuidParams('id'), asyncHandler(meetingController.getTranscript));
router.get('/:id/report/pdf', validateUuidParams('id'), asyncHandler(meetingController.downloadReportPdf));
router.get('/:id/report', validateUuidParams('id'), asyncHandler(meetingController.getReport));
router.get('/:id/media', validateUuidParams('id'), asyncHandler(meetingController.streamMedia));
router.post('/:id/upload', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.authorizeUpload), upload.single('file'), asyncHandler(meetingController.uploadMedia));
router.post('/:id/transcribe', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.transcribe));
router.post('/:id/summarize', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.summarize));
router.put('/:id/transcript', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.saveTranscript));
router.put('/:id/summary', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.updateSummary));
router.post('/:id/reindex', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.reindex));
router.get('/:id', validateUuidParams('id'), asyncHandler(meetingController.getMeeting));
router.put('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.updateMeeting));
router.delete('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.removeMeeting));

export default router;
