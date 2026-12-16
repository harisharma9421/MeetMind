import { EventEmitter } from 'events';

const emitter = new EventEmitter();
emitter.setMaxListeners(200);
const latestByJob = new Map();

export function initJobEventBus() {
  // Pure local in-process event bus; no external Redis broker required.
}

export function publishJobEvent(event) {
  const payload = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  if (payload.jobId) {
    if (['completed', 'failed', 'cancelled'].includes(payload.status)) {
      latestByJob.set(payload.jobId, payload);
      if (latestByJob.size > 200) {
        const oldestKey = latestByJob.keys().next().value;
        if (oldestKey) latestByJob.delete(oldestKey);
      }
    } else {
      const prev = latestByJob.get(payload.jobId) || {};
      latestByJob.set(payload.jobId, { ...prev, ...payload });
    }
  }
  emitter.emit('job', payload);
}

export function getLatestJobTelemetry(jobId) {
  return latestByJob.get(jobId) || null;
}

export function subscribeJobEvents(listener) {
  emitter.on('job', listener);
  return () => emitter.off('job', listener);
}
