import * as jobModel from '../models/jobModel.js';
import { cancelBackgroundJob, enqueueBackgroundJob } from '../queues/processingQueue.js';
import { getLatestJobTelemetry, subscribeJobEvents } from '../services/jobEvents.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';

export async function listWorkspaceJobs(req, res) {
  const jobs = await jobModel.listWorkspaceJobs(req.workspace.id, Math.min(Number(req.query.limit) || 50, 100));
  res.json({ jobs: mapRows(jobs) });
}

export async function listMeetingJobs(req, res) {
  const jobs = await jobModel.listJobsForMeeting(req.params.id, req.workspace.id);
  res.json({ jobs: mapRows(jobs) });
}

export async function getJob(req, res) {
  const job = await jobModel.findJobInWorkspace(req.params.jobId, req.workspace.id);
  if (!job) throw httpError(404, 'Processing job not found.');
  res.json({ job: toCamel(job) });
}

export async function cancelJob(req, res) {
  const job = await jobModel.findJobInWorkspace(req.params.jobId, req.workspace.id);
  if (!job) throw httpError(404, 'Processing job not found.');
  const cancelled = await cancelBackgroundJob(job);
  if (!cancelled) {
    throw httpError(409, 'This job has already finished and cannot be cancelled.');
  }
  res.json({ job: toCamel(cancelled) });
}

export async function retryJob(req, res) {
  const job = await jobModel.findJobInWorkspace(req.params.jobId, req.workspace.id);
  if (!job) throw httpError(404, 'Processing job not found.');
  if (!['failed', 'cancelled', 'paused'].includes(job.status)) {
    throw httpError(409, 'Only failed, paused, or cancelled jobs can be retried or resumed.');
  }
  const { job: retried } = await enqueueBackgroundJob({
    workspaceId: job.workspace_id,
    meetingId: job.meeting_id,
    requestedBy: req.user.id,
    jobType: job.job_type,
    idempotencyKey: `${job.job_type}:${job.meeting_id || job.id}:retry:${Date.now()}`,
    payload: job.payload || {},
  });
  res.status(202).json({ job: toCamel(retried) });
}

export async function streamJobEvents(req, res) {
  const job = await jobModel.findJobInWorkspace(req.params.jobId, req.workspace.id);
  if (!job) throw httpError(404, 'Processing job not found.');

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (eventName, data) => {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const latest = getLatestJobTelemetry(job.id);
  send('job', {
    ...(latest || {}),
    jobId: job.id,
    meetingId: job.meeting_id,
    workspaceId: job.workspace_id,
    jobType: job.job_type,
    status: job.status,
    stage: latest?.stage || job.stage_label,
    progress: latest?.progress ?? job.progress_pct,
    message: job.error_message || latest?.message || job.stage_label,
  });

  const unsubscribe = subscribeJobEvents((event) => {
    if (event.jobId === job.id) {
      send('job', event);
    }
  });

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
}

export async function streamMeetingEvents(req, res) {
  const meetingId = req.params.id;
  const jobs = await jobModel.listJobsForMeeting(meetingId, req.workspace.id);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (eventName, data) => {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const enrichedJobs = mapRows(jobs).map((j) => {
    const telemetry = getLatestJobTelemetry(j.id) || j.telemetry;
    return telemetry && Object.keys(telemetry).length ? { ...j, telemetry } : j;
  });
  send('snapshot', { meetingId, jobs: enrichedJobs });

  const unsubscribe = subscribeJobEvents((event) => {
    if (event.meetingId === meetingId && event.workspaceId === req.workspace.id) {
      send('job', event);
    }
  });

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
}
