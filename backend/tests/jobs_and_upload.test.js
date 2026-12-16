import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ALLOWED_MEDIA_EXTENSIONS, sourceTypeFor, validateUploadedMediaContent } from '../middleware/upload.js';
import { subscribeJobEvents, publishJobEvent, getLatestJobTelemetry } from '../services/jobEvents.js';
import { getWorkerHealth, startWorkers } from '../workers/processingWorker.js';

test('upload middleware accepts all 8 PyAV/SciPy media formats', () => {
  for (const ext of ['.wav', '.mp3', '.mp4', '.m4a', '.webm', '.ogg', '.flac', '.aac']) {
    assert.ok(ALLOWED_MEDIA_EXTENSIONS.has(ext), `Missing ${ext}`);
  }
  assert.equal(sourceTypeFor('call.webm'), 'video');
  assert.equal(sourceTypeFor('call.m4a'), 'audio');
});

test('validateUploadedMediaContent rejects empty and disguised plain-text uploads', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-upload-'));
  try {
    const emptyPath = path.join(dir, 'empty.wav');
    await fs.writeFile(emptyPath, Buffer.alloc(0));
    await assert.rejects(() => validateUploadedMediaContent(emptyPath, 'empty.wav'), { status: 400 });

    const fakeMp3 = path.join(dir, 'fake.mp3');
    await fs.writeFile(fakeMp3, 'hello this is plain text pretending to be mp3 audio');
    await assert.rejects(() => validateUploadedMediaContent(fakeMp3, 'fake.mp3'), { status: 400 });

    const validWav = path.join(dir, 'ok.wav');
    // RIFF....WAVE header
    const header = Buffer.from('524946462400000057415645666d7420', 'hex');
    await fs.writeFile(validWav, Buffer.concat([header, Buffer.alloc(32)]));
    const meta = await validateUploadedMediaContent(validWav, 'ok.wav');
    assert.equal(meta.sizeBytes, 48);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('jobEvents delivers real-time SSE events and caches latest telemetry', () => {
  const received = [];
  const unsubscribe = subscribeJobEvents((evt) => received.push(evt));
  publishJobEvent({
    jobId: 'job-1',
    status: 'processing',
    stage: 'transcribing_audio',
    progress: 45,
    model: 'base',
    computeType: 'int8',
    processedSeconds: 120,
    totalSeconds: 300,
    etaSeconds: 40,
  });
  unsubscribe();
  publishJobEvent({ jobId: 'job-1', status: 'completed', progress: 100 });

  assert.equal(received.length, 1);
  assert.equal(received[0].jobId, 'job-1');
  assert.equal(received[0].progress, 45);
  assert.equal(received[0].model, 'base');
  assert.equal(received[0].computeType, 'int8');
  assert.equal(getLatestJobTelemetry('job-1')?.status, 'completed');
});

test('local PostgreSQL async worker starts cleanly without Redis or BullMQ', async () => {
  const info = await startWorkers();
  assert.equal(info.started, true);
  assert.equal(info.mode, 'postgresql-local');
  const health = getWorkerHealth();
  assert.equal(health.mode, 'postgresql-local');
  assert.equal(health.running, true);
});
