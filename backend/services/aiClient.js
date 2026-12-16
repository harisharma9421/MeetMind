import fs from 'fs/promises';
import { createWriteStream, openAsBlob } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';

function baseUrl() {
  return (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
}

function internalKey() {
  return process.env.INTERNAL_API_KEY || '';
}

function detailMessage(detail, fallback) {
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg || JSON.stringify(item)).join(' ');
  }
  return fallback;
}

async function request(path, { method = 'GET', body, timeoutMs = 120000 } = {}) {
  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        'x-internal-key': internalKey(),
        ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const unreachable = error.name === 'TimeoutError'
      ? 'The AI service took too long to respond.'
      : 'The AI service is not running. Start the FastAPI app on port 8000 and try again.';
    const wrapped = new Error(unreachable);
    wrapped.status = 503;
    wrapped.expose = true;
    throw wrapped;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status === 401
      ? 'The API could not authenticate with the AI service. Check that INTERNAL_API_KEY matches in both .env files.'
      : detailMessage(data.detail || data.error, 'The AI service request failed.');
    const wrapped = new Error(message);
    wrapped.status = response.status === 401 ? 500 : response.status;
    wrapped.expose = true;
    throw wrapped;
  }
  return data;
}

export async function transcribeFile(filePath, filename, options = {}) {
  const fileBlob = await openAsBlob(filePath);
  const form = new FormData();
  form.append('file', fileBlob, filename || path.basename(filePath) || 'recording.wav');
  if (options.qualityMode) form.append('quality_mode', options.qualityMode);
  if (options.model) form.append('model', options.model);
  if (options.language) form.append('language', options.language);
  if (options.engine) form.append('engine', options.engine);
  if (options.task) form.append('task', options.task);
  if (options.diarize !== undefined) form.append('diarize', String(Boolean(options.diarize)));
  if (options.speakerMode) form.append('speaker_mode', String(options.speakerMode));
  if (options.expectedSpeakers) form.append('expected_speakers', String(options.expectedSpeakers));
  if (options.minSpeakers) form.append('min_speakers', String(options.minSpeakers));
  if (options.maxSpeakers) form.append('max_speakers', String(options.maxSpeakers));
  if (options.wordTimestamps !== undefined) form.append('word_timestamps', String(Boolean(options.wordTimestamps)));
  return request('/ai/transcribe', { method: 'POST', body: form, timeoutMs: 20 * 60 * 1000 });
}

async function readNdjsonStream(
  urlPath,
  { body, timeoutMs = 30 * 60 * 1000, onProgress, abortSignal, errorFallback = 'AI stream failed.' },
) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;

  let response;
  try {
    response = await fetch(`${baseUrl()}${urlPath}`, {
      method: 'POST',
      headers: {
        'x-internal-key': internalKey(),
        ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (abortSignal?.aborted) return { cancelled: true };
    const unreachable = error.name === 'TimeoutError'
      ? 'The AI service took too long to respond.'
      : 'The AI service is not running. Start the FastAPI app on port 8000 and try again.';
    const wrapped = new Error(unreachable);
    wrapped.status = 503;
    wrapped.expose = true;
    throw wrapped;
  }

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    const message = response.status === 401
      ? 'The API could not authenticate with the AI service. Check that INTERNAL_API_KEY matches in both .env files.'
      : detailMessage(data.detail || data.error, errorFallback);
    const wrapped = new Error(message);
    wrapped.status = response.status === 401 ? 500 : response.status;
    wrapped.expose = true;
    throw wrapped;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let bufferText = '';
  let finalResult = null;

  const handleLine = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let evt;
    try {
      evt = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (evt.type === 'progress' && onProgress) {
      await onProgress(evt);
    } else if (evt.type === 'result') {
      finalResult = evt.data;
    } else if (evt.type === 'cancelled') {
      finalResult = { cancelled: true };
    } else if (evt.type === 'paused') {
      finalResult = { paused: true, detail: evt.detail || 'Groq daily quota exhausted. Resume later.' };
    } else if (evt.type === 'error') {
      const wrapped = new Error(evt.detail || errorFallback);
      wrapped.status = evt.statusCode || 500;
      wrapped.expose = true;
      throw wrapped;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bufferText += decoder.decode(value, { stream: true });
      let newlineIdx = bufferText.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = bufferText.slice(0, newlineIdx);
        bufferText = bufferText.slice(newlineIdx + 1);
        await handleLine(line);
        newlineIdx = bufferText.indexOf('\n');
      }
    }
    if (bufferText.trim()) {
      await handleLine(bufferText);
    }
  } catch (error) {
    if (abortSignal?.aborted) return { cancelled: true };
    throw error;
  }

  if (!finalResult) {
    if (abortSignal?.aborted) return { cancelled: true };
    const wrapped = new Error('AI stream ended unexpectedly without returning results.');
    wrapped.status = 502;
    wrapped.expose = true;
    throw wrapped;
  }

  return finalResult;
}

export async function transcribeFileStream(
  filePath,
  filename,
  options = {},
  { onProgress, abortSignal } = {},
) {
  const fileBlob = await openAsBlob(filePath);
  const form = new FormData();
  form.append('file', fileBlob, filename || path.basename(filePath) || 'recording.wav');
  if (options.qualityMode) form.append('quality_mode', options.qualityMode);
  if (options.model) form.append('model', options.model);
  if (options.language) form.append('language', options.language);
  if (options.engine) form.append('engine', options.engine);
  if (options.task) form.append('task', options.task);
  if (options.wordTimestamps !== undefined) form.append('word_timestamps', String(Boolean(options.wordTimestamps)));

  return readNdjsonStream('/ai/transcribe/stream', {
    body: form,
    timeoutMs: 30 * 60 * 1000,
    onProgress,
    abortSignal,
    errorFallback: 'Transcription failed.',
  });
}

export async function compressMediaFile(filePath, filename, targetMaxMb = 100) {
  const fileBlob = await openAsBlob(filePath);
  const form = new FormData();
  form.append('file', fileBlob, filename || path.basename(filePath) || 'recording.bin');
  form.append('target_max_mb', String(targetMaxMb));

  let response;
  try {
    response = await fetch(`${baseUrl()}/ai/compress`, {
      method: 'POST',
      headers: { 'x-internal-key': internalKey() },
      body: form,
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
  } catch (error) {
    const unreachable = error.name === 'TimeoutError'
      ? 'Lossless media compression timed out.'
      : 'The AI service is not running. Start the FastAPI app on port 8000 so large uploads (>100 MB) can be compressed cleanly.';
    const wrapped = new Error(unreachable);
    wrapped.status = 503;
    wrapped.expose = true;
    throw wrapped;
  }

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    const message = response.status === 401
      ? 'The API could not authenticate with the AI service. Check that INTERNAL_API_KEY matches in both .env files.'
      : detailMessage(data.detail || data.error, 'Lossless media compression failed.');
    const wrapped = new Error(message);
    wrapped.status = response.status === 401 ? 500 : response.status;
    wrapped.expose = true;
    throw wrapped;
  }

  const compressedFlag = response.headers.get('x-compressed') === 'true';
  const codec = response.headers.get('x-compression-codec') || 'flac';
  const strategy = response.headers.get('x-compression-strategy') || 'lossless_flac_native';
  const originalSizeBytes = Number(response.headers.get('x-original-size') || 0);
  const compressedSizeBytesHeader = Number(response.headers.get('x-compressed-size') || 0);
  const durationSecondsRaw = Number(response.headers.get('x-duration-seconds'));
  const sampleRateRaw = Number(response.headers.get('x-sample-rate'));
  const channelsRaw = Number(response.headers.get('x-channels'));

  const ext = compressedFlag && codec === 'flac' ? '.flac' : path.extname(filePath);
  const baseName = path.basename(filePath, path.extname(filePath));
  const destPath = path.join(path.dirname(filePath), `${baseName}-compressed${ext}`);

  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(destPath));
    const stat = await fs.stat(destPath);
    return {
      compressedPath: destPath,
      compressed: compressedFlag,
      originalSizeBytes,
      compressedSizeBytes: compressedSizeBytesHeader || stat.size,
      durationSeconds: Number.isFinite(durationSecondsRaw) ? durationSecondsRaw : null,
      sampleRate: Number.isFinite(sampleRateRaw) ? sampleRateRaw : null,
      channels: Number.isFinite(channelsRaw) ? channelsRaw : null,
      codec,
      strategy,
    };
  } catch (error) {
    await fs.unlink(destPath).catch(() => {});
    throw error;
  }
}

export async function diarizeFile(
  filePath,
  filename,
  { expectedSpeakers, speakerMode, minSpeakers, maxSpeakers } = {},
) {
  const fileBlob = await openAsBlob(filePath);
  const form = new FormData();
  form.append('file', fileBlob, filename || path.basename(filePath) || 'recording.wav');
  if (speakerMode) form.append('speaker_mode', String(speakerMode));
  if (expectedSpeakers) form.append('expected_speakers', String(expectedSpeakers));
  if (minSpeakers) form.append('min_speakers', String(minSpeakers));
  if (maxSpeakers) form.append('max_speakers', String(maxSpeakers));
  return request('/ai/diarize', { method: 'POST', body: form, timeoutMs: 10 * 60 * 1000 });
}

export function indexMeeting(meetingId, userId) {
  return request('/ai/index', {
    method: 'POST',
    body: { meetingId, userId },
    timeoutMs: 120000,
  });
}

export function deleteIndex(meetingId, userId) {
  return request('/ai/index', {
    method: 'DELETE',
    body: { meetingId, userId },
  });
}

export function summarizeMeeting(meetingId, userId, jobId = null) {
  return request('/ai/summarize', {
    method: 'POST',
    body: { meetingId, userId, jobId },
    timeoutMs: 20 * 60 * 1000,
  });
}

export function summarizeMeetingStream(
  meetingId,
  userId,
  { jobId = null, onProgress, abortSignal } = {},
) {
  return readNdjsonStream('/ai/summarize/stream', {
    body: { meetingId, userId, jobId },
    timeoutMs: 30 * 60 * 1000,
    onProgress,
    abortSignal,
    errorFallback: 'Meeting summarization failed.',
  });
}

export function chatWithAssistant(payload) {
  return request('/ai/assistant/chat', {
    method: 'POST',
    body: payload,
    timeoutMs: 180000,
  });
}

export function runEvaluation(payload) {
  return request('/ai/evaluate', {
    method: 'POST',
    body: payload,
    timeoutMs: 10 * 60 * 1000,
  });
}

export async function getAiHealth() {
  try {
    return await request('/health', { timeoutMs: 4000 });
  } catch (error) {
    return { status: 'unavailable', message: error.message, groqConfigured: false };
  }
}
