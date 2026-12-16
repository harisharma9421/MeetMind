import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compressMediaFile, summarizeMeetingStream } from '../services/aiClient.js';
import {
  ALLOWED_MEDIA_EXTENSIONS,
  COMPRESSION_THRESHOLD_BYTES,
  COMPRESSION_THRESHOLD_MB,
  MAX_RAW_UPLOAD_MB,
  sourceTypeFor,
  validateUploadedMediaContent,
} from '../middleware/upload.js';
import { subscribeJobEvents, publishJobEvent, getLatestJobTelemetry } from '../services/jobEvents.js';
import { getWorkerHealth, startWorkers } from '../workers/processingWorker.js';

test('upload middleware accepts all 8 PyAV/SciPy media formats', () => {
  for (const ext of ['.wav', '.mp3', '.mp4', '.m4a', '.webm', '.ogg', '.flac', '.aac']) {
    assert.ok(ALLOWED_MEDIA_EXTENSIONS.has(ext), `Missing ${ext}`);
  }
  assert.equal(sourceTypeFor('call.webm'), 'video');
  assert.equal(sourceTypeFor('call.m4a'), 'audio');
  assert.equal(COMPRESSION_THRESHOLD_MB, 100);
  assert.equal(COMPRESSION_THRESHOLD_BYTES, 100 * 1024 * 1024);
  assert.ok(MAX_RAW_UPLOAD_MB >= 1024);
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

test('compressMediaFile streams file to /ai/compress and writes compressed FLAC output', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-compress-'));
  const fakeFlac = Buffer.from('fLaC\x00\x00\x00\x22compressed-payload');
  const origUrl = process.env.AI_SERVICE_URL;
  const origKey = process.env.INTERNAL_API_KEY;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/ai/compress');
      assert.equal(req.headers['x-internal-key'], 'unit-test-key');
      res.writeHead(200, {
        'Content-Type': 'audio/flac',
        'X-Compressed': 'true',
        'X-Original-Size': '120000000',
        'X-Compressed-Size': String(fakeFlac.length),
        'X-Duration-Seconds': '600.000',
        'X-Sample-Rate': '44100',
        'X-Channels': '2',
        'X-Compression-Codec': 'flac',
        'X-Compression-Strategy': 'lossless_flac_native',
      });
      res.end(fakeFlac);
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  process.env.AI_SERVICE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.INTERNAL_API_KEY = 'unit-test-key';

  try {
    const srcPath = path.join(dir, 'large-meeting.wav');
    await fs.writeFile(srcPath, Buffer.from('RIFFdemoWAVEcontent'));
    const res = await compressMediaFile(srcPath, 'large-meeting.wav', 100);
    assert.equal(res.compressed, true);
    assert.equal(res.codec, 'flac');
    assert.equal(res.strategy, 'lossless_flac_native');
    assert.equal(res.originalSizeBytes, 120000000);
    assert.equal(res.compressedSizeBytes, fakeFlac.length);
    assert.equal(res.durationSeconds, 600);
    assert.equal(res.sampleRate, 44100);
    assert.equal(res.channels, 2);
    assert.ok(res.compressedPath.endsWith('.flac'));
    const saved = await fs.readFile(res.compressedPath);
    assert.deepEqual(saved, fakeFlac);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (origUrl === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = origUrl;
    if (origKey === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = origKey;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('summarizeMeetingStream handles NDJSON progress, rate-limit events, and paused quota', async () => {
  const origUrl = process.env.AI_SERVICE_URL;
  const origKey = process.env.INTERNAL_API_KEY;

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ type: 'progress', stage: 'retrying_rate_limited', retryAfterSeconds: 3.1, progress: 42 })}\n`);
    res.write(`${JSON.stringify({ type: 'paused', statusCode: 429, detail: 'Daily quota exhausted.' })}\n`);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  process.env.AI_SERVICE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.INTERNAL_API_KEY = 'unit-test-key';

  try {
    const progressEvents = [];
    const res = await summarizeMeetingStream('m-1', 'u-1', {
      jobId: 'j-1',
      onProgress: (ev) => progressEvents.push(ev),
    });
    assert.equal(progressEvents.length, 1);
    assert.equal(progressEvents[0].stage, 'retrying_rate_limited');
    assert.equal(progressEvents[0].retryAfterSeconds, 3.1);
    assert.equal(res.paused, true);
    assert.match(res.detail, /Daily quota/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (origUrl === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = origUrl;
    if (origKey === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = origKey;
  }
});
