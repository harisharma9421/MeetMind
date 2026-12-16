import fs from 'fs/promises';
import path from 'path';
import { createReadStream } from 'fs';
import { createHash } from 'crypto';
import * as meetingModel from '../models/meetingModel.js';
import * as actionItemModel from '../models/actionItemModel.js';
import * as jobModel from '../models/jobModel.js';
import * as aiClient from '../services/aiClient.js';
import { enqueueBackgroundJob } from '../queues/processingQueue.js';
import { buildReportPdf } from '../services/reportService.js';
import { buildSrt, buildTxt, buildVtt } from '../services/subtitleService.js';
import { resolveStoredFile } from '../config/paths.js';
import {
  COMPRESSION_THRESHOLD_BYTES,
  COMPRESSION_THRESHOLD_MB,
  sourceTypeFor,
  validateUploadedMediaContent,
} from '../middleware/upload.js';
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
  const [participants, transcript, summary, actionItems, suggestedItems, speakers, segments, speakerParticipation, jobs] = await Promise.all([
    meetingModel.getParticipants(meeting.id),
    meetingModel.getTranscript(meeting.id),
    meetingModel.getSummary(meeting.id),
    actionItemModel.listForMeeting(meeting.id),
    actionItemModel.listSuggestionsAndDraftsForMeeting(meeting.id),
    meetingModel.listSpeakers(meeting.id),
    meetingModel.listSegments(meeting.id),
    meetingModel.getSpeakerParticipation(meeting.id),
    jobModel.listJobsForMeeting(meeting.id, meeting.workspace_id),
  ]);

  return {
    meeting: toCamel(meeting),
    participants: participants.map((row) => row.participant_name),
    transcript: transcript ? toCamel(transcript) : null,
    summary: summary ? toCamel(summary) : null,
    actionItems: mapRows(actionItems),
    suggestedItems: mapRows(suggestedItems),
    speakers: mapRows(speakers),
    segments: mapRows(segments),
    speakerParticipation: mapRows(speakerParticipation),
    jobs: mapRows(jobs),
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

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function uploadMedia(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!req.file) throw httpError(400, 'Choose an audio or video file (WAV, MP3, MP4, M4A, WebM, OGG, FLAC, AAC).');
  if (['transcribing', 'summarizing'].includes(meeting.processing_status)) {
    await fs.unlink(req.file.path).catch(() => {});
    throw httpError(409, 'Wait until the current processing step finishes.');
  }

  let validation;
  try {
    validation = await validateUploadedMediaContent(req.file.path, req.file.originalname);
  } catch (err) {
    await fs.unlink(req.file.path).catch(() => {});
    throw err;
  }

  let finalPath = req.file.path;
  let finalFilename = req.file.filename;
  let finalSizeBytes = validation.sizeBytes;
  let finalMimeType = validation.mimeType || req.file.mimetype || null;
  let finalSourceType = sourceTypeFor(req.file.originalname);
  let durationSeconds = null;
  let sampleRate = null;
  let channels = null;
  let codec = null;
  let compression = {
    compressed: false,
    originalSizeBytes: validation.sizeBytes,
    compressedSizeBytes: validation.sizeBytes,
    strategy: 'passthru',
  };

  if (validation.sizeBytes > COMPRESSION_THRESHOLD_BYTES) {
    let comp;
    try {
      comp = await aiClient.compressMediaFile(
        req.file.path,
        req.file.originalname,
        COMPRESSION_THRESHOLD_MB,
      );
    } catch (err) {
      await fs.unlink(req.file.path).catch(() => {});
      throw err;
    }

    if (comp?.compressedPath && comp.compressedPath !== req.file.path) {
      await fs.unlink(req.file.path).catch(() => {});
      finalPath = comp.compressedPath;
      finalFilename = path.basename(comp.compressedPath);
      finalSizeBytes = comp.compressedSizeBytes;
      finalMimeType = comp.codec === 'flac' ? 'audio/flac' : finalMimeType;
      finalSourceType = comp.codec === 'flac' ? 'audio' : finalSourceType;
      durationSeconds = comp.durationSeconds ?? null;
      sampleRate = comp.sampleRate ?? null;
      channels = comp.channels ?? null;
      codec = comp.codec ?? null;
      compression = {
        compressed: Boolean(comp.compressed),
        originalSizeBytes: validation.sizeBytes,
        compressedSizeBytes: comp.compressedSizeBytes,
        codec: comp.codec || 'flac',
        strategy: comp.strategy || 'lossless_flac_native',
        durationSeconds: comp.durationSeconds ?? null,
      };
    }
  }

  const sha256 = await sha256File(finalPath);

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
    filename: finalFilename,
    originalFilename: req.file.originalname,
    sourceType: finalSourceType,
    nextStatus,
  });

  await meetingModel.saveRecordingMetadata({
    meetingId: meeting.id,
    storageKey: finalFilename,
    originalFilename: req.file.originalname,
    mimeType: finalMimeType,
    sizeBytes: finalSizeBytes,
    durationSeconds,
    sampleRate,
    channels,
    codec,
    sha256,
  });

  res.json({
    ...(await meetingPayload(updated)),
    compression,
  });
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

  const qualityMode = ['fast', 'balanced', 'high_accuracy'].includes(req.body?.qualityMode)
    ? req.body.qualityMode
    : 'balanced';
  const speakerMode = ['auto', 'single', 'multi', 'exact', 'range'].includes(req.body?.speakerMode)
    ? req.body.speakerMode
    : 'auto';
  const defaultDiarize = speakerMode === 'single' ? true : (qualityMode === 'fast' ? false : true);
  const diarize = req.body?.diarize === undefined ? defaultDiarize : Boolean(req.body.diarize);

  const options = {
    qualityMode,
    model: req.body?.model || undefined,
    language: req.body?.language || undefined,
    engine: req.body?.engine || undefined,
    diarize,
    speakerMode,
    expectedSpeakers: speakerMode === 'single'
      ? 1
      : (req.body?.expectedSpeakers ? Number(req.body.expectedSpeakers) : undefined),
    minSpeakers: req.body?.minSpeakers ? Number(req.body.minSpeakers) : undefined,
    maxSpeakers: req.body?.maxSpeakers ? Number(req.body.maxSpeakers) : undefined,
    wordTimestamps: req.body?.wordTimestamps === undefined ? undefined : Boolean(req.body.wordTimestamps),
  };

  await meetingModel.updateDiarizationState(locked.id, {
    speakerMode,
    expectedSpeakers: options.expectedSpeakers ?? null,
    minSpeakers: options.minSpeakers ?? null,
    maxSpeakers: options.maxSpeakers ?? null,
  });

  let enqueued;
  try {
    enqueued = await enqueueBackgroundJob({
      workspaceId: locked.workspace_id,
      meetingId: locked.id,
      requestedBy: req.user.id,
      jobType: 'transcription',
      idempotencyKey: `transcription:${locked.id}:${locked.audio_url}:${qualityMode}:${options.model || 'default'}`,
      payload: { options },
    });
  } catch (error) {
    await meetingModel.finishProcessing(locked.id, 'failed', error.message, null);
    throw error;
  }

  res.status(202).json({
    message: 'Transcription queued. Progress updates stream automatically.',
    job: toCamel(enqueued.job),
    ...await meetingPayload(locked),
  });
}

export async function diarizeMeeting(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  if (!meeting.audio_url) {
    throw httpError(400, 'Upload an audio or video recording before identifying speakers.');
  }
  const transcript = await meetingModel.getTranscript(meeting.id);
  if (!transcript) {
    throw httpError(409, 'Transcribe the recording first before running speaker diarization.');
  }

  const speakerMode = ['auto', 'single', 'multi', 'exact', 'range'].includes(req.body?.speakerMode)
    ? req.body.speakerMode
    : 'auto';
  const expectedSpeakers = speakerMode === 'single'
    ? 1
    : (req.body?.expectedSpeakers ? Number(req.body.expectedSpeakers) : undefined);
  const minSpeakers = req.body?.minSpeakers ? Number(req.body.minSpeakers) : undefined;
  const maxSpeakers = req.body?.maxSpeakers ? Number(req.body.maxSpeakers) : undefined;

  await meetingModel.updateDiarizationState(meeting.id, {
    speakerMode,
    expectedSpeakers: expectedSpeakers ?? null,
    minSpeakers: minSpeakers ?? null,
    maxSpeakers: maxSpeakers ?? null,
    status: 'pending',
    error: null,
  });

  const enqueued = await enqueueBackgroundJob({
    workspaceId: meeting.workspace_id,
    meetingId: meeting.id,
    requestedBy: req.user.id,
    jobType: 'diarization',
    idempotencyKey: `diarization:manual:${meeting.id}:${speakerMode}:${expectedSpeakers || 'auto'}:${Date.now()}`,
    payload: { options: { speakerMode, expectedSpeakers, minSpeakers, maxSpeakers } },
  });

  const updated = await meetingModel.findAccessible(meeting.id, req.workspace.id, req.user.id);
  res.status(202).json({
    message: 'Speaker identification queued.',
    job: toCamel(enqueued.job),
    ...await meetingPayload(updated || meeting),
  });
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

  let enqueued;
  try {
    enqueued = await enqueueBackgroundJob({
      workspaceId: locked.workspace_id,
      meetingId: locked.id,
      requestedBy: req.user.id,
      jobType: 'summarization',
      idempotencyKey: `summarization:${locked.id}:${Date.now()}`,
      payload: {},
    });
  } catch (error) {
    await meetingModel.finishProcessing(locked.id, 'failed', error.message, locked.index_error);
    throw error;
  }

  res.status(202).json({
    message: 'Summarization queued. Progress updates stream automatically.',
    job: toCamel(enqueued.job),
    ...await meetingPayload(locked),
  });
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

export async function getSuggestedActionItems(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const items = await actionItemModel.listSuggestionsAndDraftsForMeeting(meeting.id);
  res.json({ suggestions: mapRows(items) });
}

export async function createActionItemDrafts(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const drafts = await actionItemModel.createDraftsFromSuggestions(meeting.id, meeting.workspace_id);
  res.json({ drafts: mapRows(drafts) });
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
  res.setHeader('Accept-Ranges', 'bytes');
  res.sendFile(filePath);
}

export async function getSegments(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const [segments, speakers, speakerParticipation] = await Promise.all([
    meetingModel.listSegments(meeting.id),
    meetingModel.listSpeakers(meeting.id),
    meetingModel.getSpeakerParticipation(meeting.id),
  ]);
  res.json({
    segments: mapRows(segments),
    speakers: mapRows(speakers),
    speakerParticipation: mapRows(speakerParticipation),
  });
}

export async function updateSegment(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const text = req.body.text !== undefined ? cleanText(req.body.text, { max: 5000, label: 'Segment text' }) : undefined;
  const speakerId = req.body.speakerId !== undefined ? (req.body.speakerId || null) : undefined;
  const updated = await meetingModel.updateSegment(meeting.id, req.params.segmentId, { text, speakerId });
  if (!updated) throw httpError(404, 'Transcript segment not found.');
  await safeIndex(meeting.id, meeting.user_id || req.user.id);
  res.json({ segment: toCamel(updated) });
}

export async function renameSpeaker(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const displayName = cleanText(req.body.displayName, { min: 1, max: 120, label: 'Speaker name' });
  const updated = await meetingModel.renameSpeaker(meeting.id, req.params.speakerId, displayName);
  if (!updated) throw httpError(404, 'Speaker not found.');
  await safeIndex(meeting.id, meeting.user_id || req.user.id);
  res.json({ speaker: toCamel(updated) });
}

export async function mergeSpeakers(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const targetSpeakerId = req.body?.targetSpeakerId;
  const sourceSpeakerIds = Array.isArray(req.body?.sourceSpeakerIds) ? req.body.sourceSpeakerIds : [];
  if (!isUuid(targetSpeakerId)) throw httpError(400, 'Select a valid target speaker.');
  for (const sid of sourceSpeakerIds) {
    if (!isUuid(sid)) throw httpError(400, 'Invalid source speaker identifier.');
  }

  const merged = await meetingModel.mergeSpeakers(meeting.id, {
    targetSpeakerId,
    sourceSpeakerIds,
  });
  if (!merged) throw httpError(404, 'Target speaker not found.');

  await safeIndex(meeting.id, meeting.user_id || req.user.id);
  const updatedMeeting = await meetingModel.findAccessible(meeting.id, req.workspace.id, req.user.id);
  res.json({
    message: merged.mergedCount
      ? `Merged ${merged.mergedCount} speaker(s) into ${merged.target.display_name}.`
      : 'No duplicate speakers merged.',
    mergedCount: merged.mergedCount,
    reassignedSegments: merged.reassignedSegments,
    ...await meetingPayload(updatedMeeting),
  });
}

export async function exportTranscript(req, res) {
  const meeting = await accessibleMeeting(req.params.id, req.workspace.id, req.user.id);
  const format = String(req.query.format || 'txt').toLowerCase();
  const includeSpeakers = req.query.speakers !== 'false';
  if (!['srt', 'vtt', 'txt', 'json'].includes(format)) {
    throw httpError(400, 'Format must be srt, vtt, txt, or json.');
  }

  const [segments, transcript, speakers] = await Promise.all([
    meetingModel.listSegments(meeting.id),
    meetingModel.getTranscript(meeting.id),
    meetingModel.listSpeakers(meeting.id),
  ]);

  const mappedSegments = mapRows(segments);
  const baseName = `${meeting.title}`.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'transcript';

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
    res.json({
      meetingId: meeting.id,
      title: meeting.title,
      meetingDate: meeting.meeting_date,
      language: meeting.language,
      speakers: mapRows(speakers),
      segments: mappedSegments,
      transcriptText: transcript?.transcript_text || '',
    });
    return;
  }

  const fallbackSegments = mappedSegments.length
    ? mappedSegments
    : (transcript?.transcript_text || '').split('\n').filter(Boolean).map((line, i) => ({
        segmentIndex: i,
        startMs: i * 5000,
        endMs: (i + 1) * 5000,
        text: line,
      }));

  if (format === 'srt') {
    res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.srt"`);
    res.send(buildSrt(fallbackSegments, { includeSpeakers }));
    return;
  }

  if (format === 'vtt') {
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.vtt"`);
    res.send(buildVtt(fallbackSegments, { includeSpeakers }));
    return;
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.txt"`);
  res.send(buildTxt(mappedSegments, transcript?.transcript_text || '', { includeSpeakers }));
}
