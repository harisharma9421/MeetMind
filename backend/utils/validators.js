const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanText(value, { min = 1, max = 200, label = 'Value' } = {}) {
  const text = String(value ?? '').trim();
  if (text.length < min) {
    const error = new Error(`${label} is required.`);
    error.status = 400;
    error.expose = true;
    throw error;
  }
  if (text.length > max) {
    const error = new Error(`${label} must be ${max} characters or fewer.`);
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return text;
}

export function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 255) {
    const error = new Error('Enter a valid email address.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return email;
}

export function cleanPassword(value) {
  const password = String(value ?? '');
  if (password.length < 8 || password.length > 72) {
    const error = new Error('Password must be between 8 and 72 characters.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return password;
}

export function cleanDate(value) {
  const date = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    const error = new Error('Enter a valid meeting date.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return date;
}

export function cleanParticipants(value) {
  const source = Array.isArray(value)
    ? value
    : String(value ?? '').split(',');
  const names = source
    .map((name) => String(name).trim())
    .filter(Boolean)
    .map((name) => name.slice(0, 120));
  return [...new Set(names)].slice(0, 30);
}

export function requireConsent(value) {
  if (value !== true) {
    const error = new Error('Confirm that you have permission to process this meeting before continuing.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
}

export function asStringList(value, maxItems = 30) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

const TASK_STATUSES = new Set(['Pending', 'In Progress', 'Completed']);

export function cleanStatus(value) {
  const status = String(value ?? '').trim();
  if (!TASK_STATUSES.has(status)) {
    const error = new Error('Status must be Pending, In Progress, or Completed.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return status;
}

export function optionalDate(value) {
  if (value === null || value === undefined || value === '') return null;
  return cleanDate(value);
}
