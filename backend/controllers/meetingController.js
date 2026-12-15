import fs from 'fs/promises';
import * as meetingModel from '../models/meetingModel.js';
import * as actionItemModel from '../models/actionItemModel.js';
import * as aiClient from '../services/aiClient.js';
import { buildReportPdf } from '../services/reportService.js';
import { resolveStoredFile } from '../config/paths.js';
import { sourceTypeFor } from '../middleware/upload.js';
import { hasMinRole, isUuid } from '../middleware/rbac.js';
import { recordAudit } from '../models/collaborationModel.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';
import {
  asStringList,
  cleanDate,
  cleanParticipants,
  cleanText,
  requireConsent,
} from '../utils/validators.js';

const NOT_SPECIFIED = 'Not specified';

async function accessibleMeeting(meetingId, workspaceId, userId) {
  const meeting = await meetingModel.findAccessible(meetingId, workspaceId, userId);
  if (!meeting) throw httpError(404, 'Meeting not found.');
  return meeting;
}

export async function authorizeUpload(req, res, next) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (['transcribing', 'summarizing'].includes(meeting.processing_status)) {
    throw httpError(409, 'Wait until the current processing step finishes.');
  }
  next();
}

async function meetingPayload(meeting) {
  const [participants, transcript, summary, actionItems] = await Promise.all([
    meetingModel.getParticipants(meeting.id),
    meetingModel.getTranscript(meeting.id),
    meetingModel.getSummary(meeting.id),
    actionItemModel.listForMeeting(meeting.id),
  ]);

  return {
    meeting: toCamel(meeting),
    participants: participants.map((row) => row.participant_name),
    transcript: transcript ? toCamel(transcript) : null,
    summary: summary ? toCamel(summary) : null,
    actionItems: mapRows(actionItems),
  };
}

function safeIndex(meetingId, userId) {
  return aiClient.indexMeeting(meetingId, userId).then(
    () => null,
    (error) => error.message || 'The transcript could not be added to semantic search.',
  );
}

export async function createMeeting(req, res) {
  const title = cleanText(req.body.title, { max: 200, label: 'Meeting title' });
  const meetingDate = cleanDate(req.body.meetingDate);
  const participants = cleanParticipants(req.body.participants);
  const projectId = req.body.projectId ? String(req.body.projectId).trim() : null;
  if (projectId && !isUuid(projectId)) throw httpError(400, 'Invalid project identifier.');
  requireConsent(req.body.consentAcknowledged);
  const transcript = String(req.body.transcript ?? '').trim();
  if (transcript.length > 200000) {
    throw httpError(400, 'Transcript is too long.');
  }

  const created = await meetingModel.createMeeting({
    userId: req.user.id,
    workspaceId: req.workspace.id,
    projectId,
    title,
    meetingDate,
    participants,
    transcript,
    consentAcknowledged: true,
  });

  let indexError = null;
  if (transcript) {
    indexError = await safeIndex(created.meeting.id, req.user.id);
    if (indexError) await meetingModel.setIndexError(created.meeting.id, indexError);
  }

  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'meeting.created',
    resourceType: 'meeting',
    resourceId: created.meeting.id,
    metadata: { title },
    ipAddress: req.ip,
  });

  const meeting = await meetingModel.findAccessible(created.meeting.id, req.workspace.id, req.user.id);
  const payload = await meetingPayload(meeting);
  res.status(201).json({ ...payload, indexWarning: indexError });
}

export async function listMeetings(req, res) {
  const search = String(req.query.search ?? '').trim().slice(0, 120);
  const projectId = req.query.projectId ? String(req.query.projectId).trim() : null;
  const status = req.query.status ? String(req.query.status).trim() : null;
  if (projectId && !isUuid(projectId)) throw httpError(400, 'Invalid project identifier.');
  const meetings = await meetingModel.listMeetings(req.workspace.id, { search, projectId, status });
  res.json({ meetings: mapRows(meetings) });
}

export async function getMeeting(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  res.json(await meetingPayload(meeting));
}

export async function updateMeeting(req, res) {
  await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const title = cleanText(req.body.title, { max: 200, label: 'Meeting title' });
  const meetingDate = cleanDate(req.body.meetingDate);
  const participants = cleanParticipants(req.body.participants);
  const projectId = req.body.projectId !== undefined
    ? (req.body.projectId ? String(req.body.projectId).trim() : null)
    : undefined;
  if (projectId && !isUuid(projectId)) throw httpError(400, 'Invalid project identifier.');
  const updated = await meetingModel.updateMeeting({
    meetingId: req.params.id,
    workspaceId: req.workspace.id,
    title,
    meetingDate,
    projectId,
    participants,
  });
  if (!updated) throw httpError(404, 'Meeting not found in this workspace.');
  res.json(await meetingPayload(updated));
}

export async function removeMeeting(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!hasMinRole(req.workspace.role, 'Admin') && meeting.user_id !== req.user.id) {
    throw httpError(403, 'Members can only delete meetings they created.');
  }
  const removed = await meetingModel.deleteMeeting(req.params.id, req.workspace.id);
  if (!removed) throw httpError(404, 'Meeting not found.');
  if (removed.audio_url) {
    const filePath = resolveStoredFile(removed.audio_url);
    await fs.unlink(filePath).catch(() => {});
  }
  await aiClient.deleteIndex(req.params.id, removed.user_id || req.user.id).catch(() => {});
  await recordAudit({
    workspaceId: req.workspace.id,
    actorId: req.user.id,
    action: 'meeting.deleted',
    resourceType: 'meeting',
    resourceId: req.params.id,
    ipAddress: req.ip,
  });
  res.json({ message: 'Meeting deleted.' });
}

export async function uploadMedia(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!req.file) throw httpError(400, 'Choose an MP3, WAV, or MP4 file.');
  if (['transcribing', 'summarizing'].includes(meeting.processing_status)) {
    await fs.unlink(req.file.path).catch(() => {});
    throw httpError(409, 'Wait until the current processing step finishes.');
  }

  if (meeting.audio_url) {
    await fs.unlink(resolveStoredFile(meeting.audio_url)).catch(() => {});
  }

  const transcript = await meetingModel.getTranscript(meeting.id);
  const nextStatus = transcript
    ? (meeting.processing_status === 'completed' ? 'completed' : 'transcribed')
    : 'uploaded';
  const updated = await meetingModel.attachFile({
    meetingId: meeting.id,
    workspaceId: req.workspace.id,
    filename: req.file.filename,
    originalFilename: req.file.originalname,
    sourceType: sourceTypeFor(req.file.originalname),
    nextStatus,
  });
  res.json(await meetingPayload(updated));
}

export async function transcribe(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!meeting.audio_url) {
    throw httpError(400, 'Upload an audio or video recording before transcription.');
  }
  const locked = await meetingModel.markStatus(
    meeting.id,
    req.workspace.id,
    ['draft', 'uploaded', 'transcribed', 'completed', 'failed'],
    'transcribing',
  );
  if (!locked) throw httpError(409, 'This meeting is already being processed.');

  res.status(202).json({
    message: 'Transcription started. This page will update when the transcript is ready.',
    ...await meetingPayload(locked),
  });

  void runTranscription(locked);
}

async function runTranscription(meeting) {
  try {
    const filePath = resolveStoredFile(meeting.audio_url);
    const result = await aiClient.transcribeFile(filePath, meeting.original_filename);
    const text = String(result.transcript || '').trim();
    if (!text) {
      throw httpError(422, 'Whisper did not detect speech in this recording.');
    }
    await meetingModel.saveTranscript(meeting.id, text, false);
    const indexError = await safeIndex(meeting.id, meeting.user_id);
    await meetingModel.finishProcessing(meeting.id, 'transcribed', null, indexError);
  } catch (error) {
    await meetingModel.finishProcessing(
      meeting.id,
      'failed',
      error.message || 'Transcription failed.',
      null,
    );
  }
}

export async function saveTranscript(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (['transcribing', 'summarizing'].includes(meeting.processing_status)) {
    throw httpError(409, 'Wait until the current processing step finishes.');
  }
  const transcriptText = cleanText(req.body.transcriptText, { max: 200000, label: 'Transcript' });
  await meetingModel.saveTranscript(meeting.id, transcriptText, true);
  if (['draft', 'uploaded', 'failed'].includes(meeting.processing_status)) {
    await meetingModel.finishProcessing(meeting.id, 'transcribed', null, meeting.index_error);
  }
  const indexError = await safeIndex(meeting.id, meeting.user_id || req.user.id);
  await meetingModel.setIndexError(meeting.id, indexError);
  const updated = await meetingModel.findAccessible(meeting.id, req.workspace.id, req.user.id);
  const payload = await meetingPayload(updated);
  res.json({ ...payload, indexWarning: indexError });
}

export async function summarize(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const transcript = await meetingModel.getTranscript(meeting.id);
  if (!transcript?.transcript_text?.trim()) {
    throw httpError(400, 'Add or generate a transcript before creating a summary.');
  }
  const locked = await meetingModel.markStatus(
    meeting.id,
    req.workspace.id,
    ['transcribed', 'completed', 'failed'],
    'summarizing',
  );
  if (!locked) throw httpError(409, 'This meeting is already being processed.');

  res.status(202).json({
    message: 'MeetMind is reading the transcript and writing the summary.',
    ...await meetingPayload(locked),
  });

  void runSummary(locked, meeting.user_id || req.user.id);
}

async function runSummary(meeting, userId) {
  try {
    const analysis = await aiClient.summarizeMeeting(meeting.id, userId);
    await meetingModel.saveAnalysis(meeting.id, normalizeAnalysis(analysis), normalizeActionItems(analysis.actionItems));
  } catch (error) {
    await meetingModel.finishProcessing(
      meeting.id,
      'failed',
      error.message || 'Summary generation failed.',
      meeting.index_error,
    );
  }
}

function normalizeAnalysis(analysis) {
  return {
    shortSummary: clip(analysis.shortSummary || analysis.short_summary, 4000) || NOT_SPECIFIED,
    detailedSummary: clip(analysis.detailedSummary || analysis.detailed_summary, 12000) || NOT_SPECIFIED,
    discussionPoints: asStringList(analysis.discussionPoints || analysis.discussion_points),
    decisions: asStringList(analysis.decisions),
    problems: asStringList(analysis.problems),
    futurePlans: asStringList(analysis.futurePlans || analysis.future_plans),
    keyTakeaways: asStringList(analysis.keyTakeaways || analysis.key_takeaways),
    truncated: Boolean(analysis.truncated),
  };
}

function normalizeActionItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 25).map((item) => ({
    taskDescription: clip(item.task || item.taskDescription, 1000),
    assignedTo: clip(item.assignedTo || item.assigned_to, 120) || NOT_SPECIFIED,
    deadline: clip(item.deadline, 120) || NOT_SPECIFIED,
    deadlineDate: safeDate(item.deadlineDate || item.deadline_date),
    priority: clip(item.priority, 40) || NOT_SPECIFIED,
  })).filter((item) => item.taskDescription);
}

function clip(value, max) {
  const text = String(value ?? '').trim();
  return text.slice(0, max);
}

function safeDate(value) {
  if (!value) return null;
  const date = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

export async function updateSummary(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const existing = await meetingModel.getSummary(meeting.id);
  if (!existing) throw httpError(400, 'Generate a summary before editing it.');

  const summary = await meetingModel.updateSummary(meeting.id, {
    shortSummary: cleanText(req.body.shortSummary, { max: 4000, label: 'Short summary' }),
    detailedSummary: cleanText(req.body.detailedSummary, { max: 12000, label: 'Detailed summary' }),
    discussionPoints: asStringList(req.body.discussionPoints),
    decisions: asStringList(req.body.decisions),
    problems: asStringList(req.body.problems),
    futurePlans: asStringList(req.body.futurePlans),
    keyTakeaways: asStringList(req.body.keyTakeaways),
  });
  res.json({ summary: toCamel(summary) });
}

export async function reindex(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const transcript = await meetingModel.getTranscript(meeting.id);
  if (!transcript) throw httpError(400, 'Add a transcript before building the search index.');
  const indexError = await safeIndex(meeting.id, meeting.user_id || req.user.id);
  await meetingModel.setIndexError(meeting.id, indexError);
  if (indexError) throw httpError(502, indexError);
  res.json({ message: 'Meeting transcript indexed for semantic search.' });
}

export async function getTranscript(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const transcript = await meetingModel.getTranscript(meeting.id);
  res.json({ transcript: transcript ? toCamel(transcript) : null });
}

export async function getReport(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  res.json(await meetingPayload(meeting));
}

export async function downloadReportPdf(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const payload = await meetingPayload(meeting);
  const filename = `${payload.meeting.title}`.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'meeting-report';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
  buildReportPdf(payload, res);
}

export async function streamMedia(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!meeting.audio_url) throw httpError(404, 'This meeting has no recording.');
  const filePath = resolveStoredFile(meeting.audio_url);
  try {
    await fs.access(filePath);
  } catch {
    throw httpError(404, 'The recording file is no longer available.');
  }
  res.sendFile(filePath);
}
