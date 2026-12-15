import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import * as meetingController from '../controllers/meetingController.js';

const router = Router();

router.use(requireAuth);
router.post('/', asyncHandler(meetingController.createMeeting));
router.get('/', asyncHandler(meetingController.listMeetings));
router.get('/:id/transcript', asyncHandler(meetingController.getTranscript));
router.get('/:id/report/pdf', asyncHandler(meetingController.downloadReportPdf));
router.get('/:id/report', asyncHandler(meetingController.getReport));
router.get('/:id/media', asyncHandler(meetingController.streamMedia));
router.post('/:id/upload', asyncHandler(meetingController.authorizeUpload), upload.single('file'), asyncHandler(meetingController.uploadMedia));
router.post('/:id/transcribe', asyncHandler(meetingController.transcribe));
router.post('/:id/summarize', asyncHandler(meetingController.summarize));
router.put('/:id/transcript', asyncHandler(meetingController.saveTranscript));
router.put('/:id/summary', asyncHandler(meetingController.updateSummary));
router.post('/:id/reindex', asyncHandler(meetingController.reindex));
router.get('/:id', asyncHandler(meetingController.getMeeting));
router.put('/:id', asyncHandler(meetingController.updateMeeting));
router.delete('/:id', asyncHandler(meetingController.removeMeeting));

export default router;
