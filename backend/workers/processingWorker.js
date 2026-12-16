import { resolveStoredFile } from '../config/paths.js';
import * as aiClient from '../services/aiClient.js';
import * as jobModel from '../models/jobModel.js';
import * as meetingModel from '../models/meetingModel.js';
import * as collaborationModel from '../models/collaborationModel.js';
import { publishJobEvent } from '../services/jobEvents.js';
import {
  clearJobAbortController,
  enqueueBackgroundJob,
  registerJobAbortController,
  registerJobRunner,
} from '../queues/processingQueue.js';
import { asStringList } from '../utils/validators.js';

const NOT_SPECIFIED = 'Not specified';

let workerStarted = false;

async function isCancelled(jobId) {
  const row = await jobModel.findJobById(jobId);
  return !row || row.status === 'cancelled';
}

async function reportStage(
  job,
  { status = 'processing', stage, progress, message, attempts, telemetry = {} },
) {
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
    ...telemetry,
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
    executiveSummary: clip(analysis.executiveSummary || analysis.shortSummary, 4000) || NOT_SPECIFIED,
    discussionPoints: asStringList(analysis.discussionPoints || analysis.discussion_points),
    decisions: asStringList(analysis.decisions),
    problems: asStringList(analysis.problems),
    futurePlans: asStringList(analysis.futurePlans || analysis.future_plans),
    keyTakeaways: asStringList(analysis.keyTakeaways || analysis.key_takeaways),
    topics: asStringList(analysis.topics),
    openQuestions: asStringList(analysis.openQuestions || analysis.open_questions),
    commitments: asStringList(analysis.commitments),
    followUps: asStringList(analysis.followUps || analysis.follow_ups),
    modelName: analysis.metrics?.reduceModel || null,
    promptVersion: 'v2.1',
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
  let preserveMeetingOnError = ['diarization', 'indexing'].includes(job.job_type);

  try {
    if (job.job_type === 'transcription') {
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting || !meeting.audio_url) {
        throw new Error('Meeting recording not found for transcription.');
      }

      const opts = payload.options || {};
      await reportStage(job, {
        stage: 'validating_recording',
        progress: 2,
        message: 'Validating recording and preparing speech engine',
        attempts: attemptsMade,
        telemetry: { indeterminate: true, qualityMode: opts.qualityMode || 'balanced' },
      });

      const filePath = resolveStoredFile(meeting.audio_url);
      const abortController = new AbortController();
      registerJobAbortController(job.id, abortController);

      let lastDbSyncAt = 0;
      let lastStage = '';
      let lastPct = 2;

      let result;
      try {
        result = await aiClient.transcribeFileStream(
          filePath,
          meeting.original_filename,
          opts,
          {
            abortSignal: abortController.signal,
            onProgress: async (evt) => {
              const stage = evt.stage || 'transcribing_audio';
              const progress = Number.isFinite(evt.progress) ? Math.min(94, Math.max(2, Math.round(evt.progress))) : lastPct;
              lastPct = progress;

              const telemetry = {
                engine: evt.engine,
                model: evt.model,
                device: evt.device,
                computeType: evt.computeType,
                audioDurationSeconds: evt.audioDurationSeconds ?? evt.totalSeconds,
                processedSeconds: evt.processedSeconds,
                totalSeconds: evt.totalSeconds,
                elapsedSeconds: evt.elapsedSeconds,
                etaSeconds: evt.etaSeconds,
                indeterminate: Boolean(evt.indeterminate),
                segmentCount: evt.segmentCount,
              };

              publishJobEvent({
                jobId: job.id,
                meetingId,
                workspaceId: job.workspace_id,
                jobType: job.job_type,
                status: 'processing',
                stage,
                progress,
                message: evt.message || stage,
                segment: evt.segment,
                ...telemetry,
              });

              const now = Date.now();
              if (stage !== lastStage || now - lastDbSyncAt >= 1500) {
                lastStage = stage;
                lastDbSyncAt = now;
                await jobModel.updateJobProgress(job.id, {
                  status: 'processing',
                  progressPct: progress,
                  stageLabel: evt.message || stage,
                  attempts: attemptsMade,
                  started: true,
                });
              }
            },
          },
        );
      } finally {
        clearJobAbortController(job.id);
      }

      if (result?.cancelled || await isCancelled(job.id)) {
        await meetingModel.finishProcessing(meetingId, 'failed', 'Transcription cancelled by user.', null);
        await reportStage(job, {
          status: 'cancelled',
          stage: 'cancelled',
          progress: lastPct,
          message: 'Transcription cancelled',
        });
        return { cancelled: true };
      }

      const text = String(result.transcript || '').trim();
      if (!text) {
        throw new Error('Whisper did not detect speech in this recording.');
      }

      await reportStage(job, {
        stage: 'saving_transcript',
        progress: 95,
        message: 'Saving timestamped transcript segments',
        telemetry: {
          engine: result.engine,
          model: result.model,
          device: result.device,
          computeType: result.computeType,
          audioDurationSeconds: result.durationSeconds,
          processedSeconds: result.durationSeconds,
          totalSeconds: result.durationSeconds,
          elapsedSeconds: result.performance?.inferenceSeconds ?? null,
          indeterminate: false,
        },
      });

      await meetingModel.saveTranscript(meetingId, text, false);
      if (Array.isArray(result.segments) && result.segments.length > 0) {
        await meetingModel.saveTranscriptSegments(meetingId, {
          segments: result.segments,
          language: result.language || null,
          durationSeconds: result.durationSeconds ?? null,
        });
      }

      // Transcript is now persisted and immediately usable, even before diarization/indexing finishes.
      await meetingModel.finishProcessing(meetingId, 'transcribed', null, null);
      preserveMeetingOnError = true;

      publishJobEvent({
        jobId: job.id,
        meetingId,
        workspaceId: job.workspace_id,
        jobType: job.job_type,
        status: 'processing',
        stage: 'transcript_ready',
        progress: 98,
        message: 'Transcript ready',
        engine: result.engine,
        model: result.model,
        device: result.device,
        computeType: result.computeType,
        audioDurationSeconds: result.durationSeconds,
      });

      await reportStage(job, {
        status: 'completed',
        stage: 'completed',
        progress: 100,
        message: 'Transcription completed',
        telemetry: {
          engine: result.engine,
          model: result.model,
          device: result.device,
          computeType: result.computeType,
          audioDurationSeconds: result.durationSeconds,
          processedSeconds: result.durationSeconds,
          totalSeconds: result.durationSeconds,
          elapsedSeconds: result.performance?.inferenceSeconds ?? null,
          indeterminate: false,
        },
      });

      const shouldDiarize = opts.diarize !== false;
      if (shouldDiarize) {
        await enqueueBackgroundJob({
          workspaceId: job.workspace_id,
          meetingId,
          requestedBy: job.requested_by,
          jobType: 'diarization',
          idempotencyKey: `diarization:${meetingId}:${job.id}`,
          payload: {
            options: {
              speakerMode: opts.speakerMode || 'auto',
              expectedSpeakers: opts.expectedSpeakers,
              minSpeakers: opts.minSpeakers,
              maxSpeakers: opts.maxSpeakers,
            },
          },
        }).catch((err) => {
          console.warn('Auto-enqueue diarization warning:', err.message);
        });
      } else {
        await enqueueBackgroundJob({
          workspaceId: job.workspace_id,
          meetingId,
          requestedBy: job.requested_by,
          jobType: 'indexing',
          idempotencyKey: `indexing:${meetingId}:${job.id}`,
          payload: {},
        }).catch((err) => {
          console.warn('Auto-enqueue indexing warning:', err.message);
        });
      }

      if (job.requested_by) {
        await collaborationModel.createNotification({
          userId: job.requested_by,
          workspaceId: job.workspace_id,
          type: 'job.transcription_completed',
          title: `Transcription ready: ${meeting.title}`,
          body: shouldDiarize
            ? 'Transcript is ready to read while speaker identification finishes.'
            : 'Review transcript segments before generating meeting intelligence.',
          link: `/meeting/${meetingId}`,
        });
      }
      return { ok: true };
    }

    if (job.job_type === 'diarization') {
      preserveMeetingOnError = true;
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting || !meeting.audio_url) {
        throw new Error('Meeting recording not found for speaker diarization.');
      }

      await reportStage(job, {
        stage: 'identifying_speakers',
        progress: 25,
        message: 'Identifying speakers in audio waveform',
        attempts: attemptsMade,
        telemetry: { indeterminate: true },
      });

      const filePath = resolveStoredFile(meeting.audio_url);
      const diarization = await aiClient.diarizeFile(filePath, meeting.original_filename, {
        speakerMode: payload.options?.speakerMode || 'auto',
        expectedSpeakers: payload.options?.expectedSpeakers,
        minSpeakers: payload.options?.minSpeakers,
        maxSpeakers: payload.options?.maxSpeakers,
      });

      if (await isCancelled(job.id)) {
        return { cancelled: true };
      }

      if (!diarization.available || !Array.isArray(diarization.turns) || diarization.turns.length === 0) {
        const dStatus = diarization.status === 'failed' ? 'failed' : 'unavailable';
        const dReason = diarization.reason || 'Speaker diarization unavailable; transcript preserved.';
        await meetingModel.updateDiarizationState(meetingId, {
          status: dStatus,
          error: dReason,
          speakerCountRaw: diarization.speakerCountRaw ?? 0,
        });
        await reportStage(job, {
          status: dStatus === 'failed' ? 'failed' : 'completed',
          stage: dStatus === 'failed' ? 'failed' : 'unavailable',
          progress: 100,
          message: dReason,
          errorMessage: dStatus === 'failed' ? dReason : undefined,
          telemetry: {
            indeterminate: false,
            speakerCount: 0,
            speakerCountRaw: 0,
            diarizationStatus: dStatus,
            speakerMode: payload.options?.speakerMode || 'auto',
          },
        });
        return { ok: dStatus !== 'failed', available: false, status: dStatus };
      }

      const rawSpeakerCount = diarization.speakerCountRaw ?? diarization.speakerCount ?? 0;
      await reportStage(job, {
        stage: 'aligning_speakers',
        progress: 80,
        message: `Aligning ${diarization.speakerCount} speaker${diarization.speakerCount === 1 ? '' : 's'} with transcript segments`,
        telemetry: {
          indeterminate: false,
          speakerCount: diarization.speakerCount,
          speakerCountRaw: rawSpeakerCount,
          engine: diarization.engine,
          speakerMode: diarization.speakerMode || payload.options?.speakerMode || 'auto',
        },
      });

      const applied = await meetingModel.applySpeakerTurns(meetingId, diarization.turns, {
        status: diarization.status || 'completed',
        error: null,
        speakerCountRaw: rawSpeakerCount,
      });

      await reportStage(job, {
        status: 'completed',
        stage: 'completed',
        progress: 100,
        message: `Identified ${applied.speakerCount} speaker${applied.speakerCount === 1 ? '' : 's'} (${diarization.engine || 'diarizer'})`,
        telemetry: {
          indeterminate: false,
          speakerCount: applied.speakerCount,
          speakerCountRaw: rawSpeakerCount,
          engine: diarization.engine,
          diarizationStatus: diarization.status || 'completed',
          speakerMode: diarization.speakerMode || payload.options?.speakerMode || 'auto',
          latencySeconds: diarization.latencySeconds,
        },
      });

      await enqueueBackgroundJob({
        workspaceId: job.workspace_id,
        meetingId,
        requestedBy: job.requested_by,
        jobType: 'indexing',
        idempotencyKey: `indexing:${meetingId}:${job.id}`,
        payload: {},
      }).catch((err) => {
        console.warn('Post-diarization indexing warning:', err.message);
      });
      return { ok: true, speakerCount: applied.speakerCount };
    }

    if (job.job_type === 'summarization') {
      const meeting = await meetingModel.findAccessible(meetingId, job.workspace_id, job.requested_by);
      if (!meeting) throw new Error('Meeting not found for summarization.');

      await reportStage(job, {
        stage: 'preparing_transcript',
        progress: 5,
        message: 'Preparing transcript and checking summarization checkpoints',
        attempts: attemptsMade,
        telemetry: { indeterminate: true },
      });

      const abortController = new AbortController();
      registerJobAbortController(job.id, abortController);
      let lastDbSyncAt = 0;
      let lastStage = '';
      let lastPct = 5;
      let analysis;

      try {
        analysis = await aiClient.summarizeMeetingStream(
          meetingId,
          meeting.user_id,
          {
            jobId: job.id,
            abortSignal: abortController.signal,
            onProgress: async (evt) => {
              const stage = evt.stage || 'summarizing_excerpts';
              const progress = Number.isFinite(evt.progress) ? Math.min(96, Math.max(5, Math.round(evt.progress))) : lastPct;
              lastPct = progress;
              const telemetry = {
                strategy: evt.strategy,
                model: evt.model,
                wordCount: evt.wordCount,
                totalChunks: evt.totalChunks,
                completedChunks: evt.completedChunks,
                cachedChunks: evt.cachedChunks,
                activeChunks: evt.activeChunks,
                failedChunks: evt.failedChunks,
                retryAfterSeconds: evt.retryAfterSeconds,
                estimatedAvailableTokens: evt.estimatedAvailableTokens,
                elapsedSeconds: evt.elapsedSeconds,
                etaSeconds: evt.etaSeconds,
                indeterminate: stage === 'waiting_for_api_capacity' || stage === 'retrying_rate_limited',
              };

              publishJobEvent({
                jobId: job.id,
                meetingId,
                workspaceId: job.workspace_id,
                jobType: job.job_type,
                status: 'processing',
                stage,
                progress,
                message: evt.message || stage,
                ...telemetry,
              });

              const now = Date.now();
              if (stage !== lastStage || now - lastDbSyncAt >= 1200) {
                lastStage = stage;
                lastDbSyncAt = now;
                await jobModel.updateJobProgress(job.id, {
                  status: 'processing',
                  progressPct: progress,
                  stageLabel: evt.message || stage,
                  attempts: attemptsMade,
                  telemetry,
                  started: true,
                });
              }
            },
          },
        );
      } finally {
        clearJobAbortController(job.id);
      }

      if (analysis?.paused) {
        const pauseMsg = analysis.detail || 'Groq daily quota exhausted. Completed excerpts are saved; resume later.';
        await meetingModel.finishProcessing(meetingId, 'transcribed', null, meeting.index_error);
        await reportStage(job, {
          status: 'paused',
          stage: 'paused',
          progress: lastPct,
          message: pauseMsg,
          telemetry: { indeterminate: false, paused: true },
        });
        return { paused: true, message: pauseMsg };
      }

      if (analysis?.cancelled || await isCancelled(job.id)) {
        await meetingModel.finishProcessing(meetingId, 'transcribed', 'Summarization cancelled. Completed excerpts preserved.', null);
        await reportStage(job, {
          status: 'cancelled',
          stage: 'cancelled',
          progress: lastPct,
          message: 'Summarization cancelled (checkpoints preserved)',
        });
        return { cancelled: true };
      }

      await reportStage(job, {
        stage: 'persisting_intelligence',
        progress: 96,
        message: 'Saving structured summary and reviewable action items',
        telemetry: analysis.metrics || {},
      });

      await meetingModel.saveAnalysis(meetingId, normalizeAnalysis(analysis), normalizeActionItems(analysis.actionItems));

      await reportStage(job, {
        status: 'completed',
        stage: 'completed',
        progress: 100,
        message: 'AI summary and action items ready for review',
        telemetry: { ...(analysis.metrics || {}), indeterminate: false },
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
    if (meetingId && job.job_type === 'indexing') {
      await meetingModel.setIndexError(meetingId, errMsg).catch(() => {});
    } else if (meetingId && !preserveMeetingOnError) {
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

async function runWithRetries(job) {
  const maxAttempts = Math.max(1, Number(process.env.JOB_MAX_ATTEMPTS) || 3);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (await isCancelled(job.id)) return { cancelled: true };
    try {
      return await executeJobRecord(job, attempt);
    } catch (error) {
      const transient = !/not found|does not match|empty|unsupported|consent/i.test(error.message || '');
      if (!transient || attempt >= maxAttempts) {
        return { failed: true, error: error.message };
      }
      const delayMs = Math.min(1000 * 2 ** (attempt - 1), 8000);
      await jobModel.updateJobProgress(job.id, {
        status: 'queued',
        stageLabel: `Retry ${attempt}/${maxAttempts} scheduled`,
        attempts: attempt,
      });
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return { failed: true };
}

export async function startWorkers() {
  registerJobRunner(runWithRetries);
  workerStarted = true;
  const concurrency = Math.max(1, Number(process.env.JOB_CONCURRENCY) || 2);
  console.log(`PostgreSQL local async runner active (concurrency=${concurrency}).`);
  return { started: true, mode: 'postgresql-local', concurrency };
}

export function getWorkerHealth() {
  return {
    mode: 'postgresql-local',
    activeWorkers: workerStarted ? 1 : 0,
    running: workerStarted,
  };
}
