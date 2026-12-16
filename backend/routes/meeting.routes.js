import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, resolveWorkspaceContext, validateUuidParams } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import * as meetingController from '../controllers/meetingController.js';
import * as jobController from '../controllers/jobController.js';

const router = Router();

router.use(requireAuth, resolveWorkspaceContext);
router.post('/', requireRole('Member'), asyncHandler(meetingController.createMeeting));
router.get('/', asyncHandler(meetingController.listMeetings));
router.get('/:id/events', validateUuidParams('id'), asyncHandler(jobController.streamMeetingEvents));
router.get('/:id/jobs', validateUuidParams('id'), asyncHandler(jobController.listMeetingJobs));
router.get('/:id/transcript/export', validateUuidParams('id'), asyncHandler(meetingController.exportTranscript));
router.get('/:id/transcript', validateUuidParams('id'), asyncHandler(meetingController.getTranscript));
router.get('/:id/segments', validateUuidParams('id'), asyncHandler(meetingController.getSegments));
router.put('/:id/segments/:segmentId', validateUuidParams('id', 'segmentId'), requireRole('Member'), asyncHandler(meetingController.updateSegment));
router.post('/:id/speakers/merge', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.mergeSpeakers));
router.put('/:id/speakers/:speakerId', validateUuidParams('id', 'speakerId'), requireRole('Member'), asyncHandler(meetingController.renameSpeaker));
router.get('/:id/report/pdf', validateUuidParams('id'), asyncHandler(meetingController.downloadReportPdf));
router.get('/:id/report', validateUuidParams('id'), asyncHandler(meetingController.getReport));
router.get('/:id/media', validateUuidParams('id'), asyncHandler(meetingController.streamMedia));
router.post('/:id/upload', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.authorizeUpload), upload.single('file'), asyncHandler(meetingController.uploadMedia));
router.post('/:id/transcribe', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.transcribe));
router.post('/:id/diarize', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.diarizeMeeting));
router.post('/:id/summarize', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.summarize));
router.get('/:id/action-items/suggestions', validateUuidParams('id'), asyncHandler(meetingController.getSuggestedActionItems));
router.post('/:id/action-items/drafts', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.createActionItemDrafts));
router.put('/:id/transcript', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.saveTranscript));
router.put('/:id/summary', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.updateSummary));
router.post('/:id/reindex', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.reindex));
router.get('/:id', validateUuidParams('id'), asyncHandler(meetingController.getMeeting));
router.put('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.updateMeeting));
router.delete('/:id', validateUuidParams('id'), requireRole('Member'), asyncHandler(meetingController.removeMeeting));

export default router;
