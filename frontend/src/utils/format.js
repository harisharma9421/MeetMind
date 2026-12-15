export function dateLabel(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!value) return 'Not specified';
  return new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, options);
}

export function shortDate(value) {
  return dateLabel(value, { month: 'short', day: 'numeric' });
}

export function dateTimeLabel(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDuration(seconds) {
  if (!seconds && seconds !== 0) return '—';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatMs(ms) {
  if (ms === null || ms === undefined) return '00:00';
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function initials(name) {
  return (String(name || 'U').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('') || 'U').toUpperCase();
}
