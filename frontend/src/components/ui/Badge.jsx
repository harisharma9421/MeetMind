const STATUS_STYLES = {
  completed: { label: 'Ready', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  transcribed: { label: 'Transcript ready', cls: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' },
  uploaded: { label: 'Uploaded', cls: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  transcribing: { label: 'Transcribing', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'bg-indigo-500 animate-pulse' },
  summarizing: { label: 'Summarizing', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'bg-indigo-500 animate-pulse' },
  failed: { label: 'Needs attention', cls: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
};

export function StatusBadge({ status }) {
  const cfg = STATUS_STYLES[status] || STATUS_STYLES.draft;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${cfg.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

const PRIORITY_STYLES = {
  urgent: 'bg-rose-100 text-rose-800 border-rose-200',
  high: 'bg-rose-50 text-rose-700 border-rose-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export function PriorityBadge({ priority }) {
  const key = String(priority || '').toLowerCase();
  const cls = PRIORITY_STYLES[key] || 'bg-slate-100 text-slate-600 border-slate-200';
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${cls}`}>
      {priority || 'Not specified'}
    </span>
  );
}

const ROLE_STYLES = {
  Owner: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Admin: 'bg-sky-50 text-sky-700 border-sky-200',
  Member: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Viewer: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function RoleBadge({ role }) {
  const cls = ROLE_STYLES[role] || ROLE_STYLES.Member;
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {role || 'Member'}
    </span>
  );
}
