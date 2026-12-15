import { Worker } from 'bullmq';
import { checkRedisHealth, createRedisConnection } from '../config/redis.js';
import { resolveStoredFile } from '../config/paths.js';
import * as aiClient from '../services/aiClient.js';
import * as jobModel from '../models/jobModel.js';
import * as meetingModel from '../models/meetingModel.js';
import * as collaborationModel from '../models/collaborationModel.js';
import { publishJobEvent } from '../services/jobEvents.js';
import { AI_QUEUE, registerInlineRunner, TRANSCRIPTION_QUEUE } from '../queues/processingQueue.js';
import { asStringList } from '../utils/validators.js';

const NOT_SPECIFIED = 'Not specified';

let workers = [];

async function isCancelled(jobId) {
  const row = await jobModel.findJobById(jobId);
  return !row || row.status === 'cancelled';
}

async function reportStage(job, { status = 'processing', stage, progress, message, attempts }) {
  const updated = await jobModel.updateJobProgress(job.id, {
    status,
    progressPct: progress,
    stageLabel: message || stage,
    attempts,
    started: status === 'processing',
    completed: ['completed', 'failed', 'cancelled'].includes(status),
  });
  publishJobEvent({
    jobId: job.id,
    meetingId: job.meeting_id,
    workspaceId: job.workspace_id,
    jobType: job.job_type,
    status,
    stage,
    progress,
    message: message || stage,
  });
  return updated;
}

function clip(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function safeDate(value) {
  if (!value) return null;
  const date = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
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
  return items
    .slice(0, 25)
    .map((item) => ({
      taskDescription: clip(item.task || item.taskDescription, 1000),
      assignedTo: clip(item.assignedTo || item.assigned_to, 120) || NOT_SPECIFIED,
      deadline: clip(item.deadline, 120) || NOT_SPECIFIED,
      deadlineDate: safeDate(item.deadlineDate || item.deadline_date),
      priority: clip(item.priority, 40) || NOT_SPECIFIED,
    }))
    .filter((item) => item.taskDescription);
}

export async function executeJobRecord(job, attemptsMade = 0) {
  if (await isCancelled(job.id)) return { cancelled: true };

  const payload = job.payload || {};
  const meetingId = job.meeting_id;

  try {
    if (job.job_type === 'transcription') {
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting || !meeting.audio_url) {
        throw new Error('Meeting recording not found for transcription.');
      }

      await reportStage(job, {
        stage: 'decoding_and_transcription',
        progress: 20,
        message: 'Decoding audio with PyAV/SciPy and running Whisper',
        attempts: attemptsMade,
      });

      const filePath = resolveStoredFile(meeting.audio_url);
      const result = await aiClient.transcribeFile(filePath, meeting.original_filename, payload.options || {});

      if (await isCancelled(job.id)) {
        await meetingModel.finishProcessing(meetingId, 'failed', 'Transcription cancelled by user.', null);
        return { cancelled: true };
      }

      const text = String(result.transcript || '').trim();
      if (!text) {
        throw new Error('Whisper did not detect speech in this recording.');
      }

      await reportStage(job, {
        stage: 'persisting_segments',
        progress: 75,
        message: result.diarization?.available
          ? `Saving timestamped segments (${result.diarization.speakerCount} speakers)`
          : 'Saving timestamped transcript segments',
      });

      await meetingModel.saveTranscript(meetingId, text, false);
      if (Array.isArray(result.segments) && result.segments.length > 0) {
        await meetingModel.saveTranscriptSegments(meetingId, {
          segments: result.segments,
          language: result.language || null,
          durationSeconds: result.durationSeconds ?? null,
        });
      }

      await reportStage(job, {
        stage: 'indexing',
        progress: 90,
        message: 'Indexing transcript embeddings in ChromaDB',
      });

      let indexError = null;
      try {
        await aiClient.indexMeeting(meetingId, meeting.user_id);
      } catch (err) {
        indexError = err.message || 'Semantic indexing failed.';
      }
      await meetingModel.finishProcessing(meetingId, 'transcribed', null, indexError);

      await reportStage(job, {
        status: 'completed',
        stage: 'completed',
        progress: 100,
        message: 'Transcription completed',
      });

      if (job.requested_by) {
        await collaborationModel.createNotification({
          userId: job.requested_by,
          workspaceId: job.workspace_id,
          type: 'job.transcription_completed',
          title: `Transcription ready: ${meeting.title}`,
          body: 'Review transcript segments and speaker labels before summarizing.',
          link: `/meeting/${meetingId}`,
        });
      }
      return { ok: true };
    }

    if (job.job_type === 'summarization') {
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting) throw new Error('Meeting not found for summarization.');

      await reportStage(job, {
        stage: 'summarization',
        progress: 35,
        message: 'Analyzing transcript with Groq LLM',
        attempts: attemptsMade,
      });

      const analysis = await aiClient.summarizeMeeting(meetingId, meeting.user_id);
      if (await isCancelled(job.id)) {
        await meetingModel.finishProcessing(meetingId, 'transcribed', 'Summarization cancelled.', null);
        return { cancelled: true };
      }

      await reportStage(job, {
        stage: 'persisting_intelligence',
        progress: 85,
        message: 'Saving structured summary and reviewable action items',
      });

      await meetingModel.saveAnalysis(meetingId, normalizeAnalysis(analysis), normalizeActionItems(analysis.actionItems));

      await reportStage(job, {
        status: 'completed',
        stage: 'completed',
        progress: 100,
        message: 'AI summary and action items ready for review',
      });

      if (job.requested_by) {
        await collaborationModel.createNotification({
          userId: job.requested_by,
          workspaceId: job.workspace_id,
          type: 'job.summarization_completed',
          title: `AI intelligence ready: ${meeting.title}`,
          body: 'Summary and extracted action items are ready for review.',
          link: `/meeting/${meetingId}`,
        });
      }
      return { ok: true };
    }

    if (job.job_type === 'indexing') {
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting) throw new Error('Meeting not found for indexing.');
      await reportStage(job, { stage: 'indexing', progress: 40, message: 'Generating Hugging Face embeddings', attempts: attemptsMade });
      await aiClient.indexMeeting(meetingId, meeting.user_id);
      await meetingModel.setIndexError(meetingId, null);
      await reportStage(job, { status: 'completed', stage: 'completed', progress: 100, message: 'Semantic index updated' });
      return { ok: true };
    }

    throw new Error(`Unsupported job type: ${job.job_type}`);
  } catch (error) {
    const errMsg = error.message || 'Background processing failed.';
    await jobModel.updateJobProgress(job.id, {
      status: 'failed',
      stageLabel: 'Failed',
      attempts: attemptsMade,
      errorMessage: errMsg,
      completed: true,
    });
    if (meetingId) {
      await meetingModel.finishProcessing(meetingId, 'failed', errMsg, null);
    }
    publishJobEvent({
      jobId: job.id,
      meetingId,
      workspaceId: job.workspace_id,
      jobType: job.job_type,
      status: 'failed',
      stage: 'failed',
      progress: 0,
      message: errMsg,
    });
    throw error;
  }
}

export async function startWorkers() {
  registerInlineRunner((job) => executeJobRecord(job, 1).catch(() => {}));

  const redis = await checkRedisHealth();
  if (redis.status !== 'ok') {
    console.warn('Redis unavailable; BullMQ workers did not start. Start Redis for durable queues.');
    return { started: false, reason: redis.error || 'Redis unavailable' };
  }

  if (workers.length > 0) return { started: true, count: workers.length };

  const transcriptionConc = Math.max(1, Number(process.env.TRANSCRIPTION_WORKER_CONCURRENCY) || 1);
  const aiConc = Math.max(1, Number(process.env.AI_WORKER_CONCURRENCY) || 1);

  const processor = async (bullJob) => {
    const jobRow = await jobModel.findJobById(bullJob.data.jobId);
    if (!jobRow) return;
    return executeJobRecord(jobRow, (bullJob.attemptsMade || 0) + 1);
  };

  const tWorker = new Worker(TRANSCRIPTION_QUEUE, processor, {
    connection: createRedisConnection({ maxRetriesPerRequest: null }),
    concurrency: transcriptionConc,
  });
  const aWorker = new Worker(AI_QUEUE, processor, {
    connection: createRedisConnection({ maxRetriesPerRequest: null }),
    concurrency: aiConc,
  });

  tWorker.on('error', (err) => console.error('Transcription worker error:', err.message));
  aWorker.on('error', (err) => console.error('AI worker error:', err.message));

  workers = [tWorker, aWorker];
  console.log(`BullMQ workers active (transcription=${transcriptionConc}, ai=${aiConc}).`);
  return { started: true, count: workers.length };
}

export function getWorkerHealth() {
  return {
    activeWorkers: workers.length,
    running: workers.some((w) => w.isRunning()),
  };
}
