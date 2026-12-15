import fs from 'fs/promises';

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
  const buffer = await fs.readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename || 'recording.wav');
  if (options.model) form.append('model', options.model);
  if (options.language) form.append('language', options.language);
  if (options.diarize !== undefined) form.append('diarize', String(Boolean(options.diarize)));
  if (options.expectedSpeakers) form.append('expected_speakers', String(options.expectedSpeakers));
  if (options.wordTimestamps !== undefined) form.append('word_timestamps', String(Boolean(options.wordTimestamps)));
  return request('/ai/transcribe', { method: 'POST', body: form, timeoutMs: 15 * 60 * 1000 });
}

export async function diarizeFile(filePath, filename, { expectedSpeakers } = {}) {
  const buffer = await fs.readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename || 'recording.wav');
  if (expectedSpeakers) form.append('expected_speakers', String(expectedSpeakers));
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

export function summarizeMeeting(meetingId, userId) {
  return request('/ai/summarize', {
    method: 'POST',
    body: { meetingId, userId },
    timeoutMs: 180000,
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
