import { shortDate } from './format';

export const KANBAN_COLUMNS = [
  {
    key: 'backlog',
    label: 'Backlog',
    dotCls: 'bg-slate-400',
    columnCls: 'bg-slate-100/75 border-slate-200',
    badgeCls: 'bg-white text-slate-700 border-slate-200',
  },
  {
    key: 'doing',
    label: 'Doing',
    dotCls: 'bg-indigo-600',
    columnCls: 'bg-indigo-50/45 border-indigo-200/80',
    badgeCls: 'bg-white text-indigo-700 border-indigo-200',
  },
  {
    key: 'review',
    label: 'Review',
    dotCls: 'bg-amber-500',
    columnCls: 'bg-amber-50/45 border-amber-200/80',
    badgeCls: 'bg-white text-amber-800 border-amber-200',
  },
  {
    key: 'done',
    label: 'Done',
    dotCls: 'bg-emerald-600',
    columnCls: 'bg-emerald-50/45 border-emerald-200/80',
    badgeCls: 'bg-white text-emerald-700 border-emerald-200',
  },
];

const LEGACY_STATUS_MAP = {
  backlog: 'backlog',
  pending: 'backlog',
  doing: 'doing',
  'in progress': 'doing',
  in_progress: 'doing',
  review: 'review',
  done: 'done',
  completed: 'done',
};

export function normalizeTaskStatus(status) {
  return LEGACY_STATUS_MAP[String(status || 'backlog').trim().toLowerCase()] || 'backlog';
}

export function statusLabel(status) {
  const key = normalizeTaskStatus(status);
  return KANBAN_COLUMNS.find((c) => c.key === key)?.label || 'Backlog';
}

/** Local calendar YYYY-MM-DD key without UTC toISOString() timezone shifts. */
export function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function taskDateKey(task) {
  if (!task?.deadlineDate) return '';
  return String(task.deadlineDate).slice(0, 10);
}

export function isOverdueTask(task, todayKey = localDateKey()) {
  const key = normalizeTaskStatus(task?.status);
  if (key === 'done') return false;
  const due = taskDateKey(task);
  return Boolean(due && due < todayKey);
}

export function displayAssignee(task) {
  const val = String(task?.assignedTo || '').trim();
  if (!val || val.toLowerCase() === 'not specified') return 'Unassigned';
  return val;
}

export function displayDeadline(task) {
  const due = taskDateKey(task);
  if (due) return shortDate(due);
  const raw = String(task?.deadline || '').trim();
  if (!raw || raw.toLowerCase() === 'not specified') return 'No due date';
  return raw;
}

export function taskTitle(task) {
  const t = String(task?.title || '').trim();
  if (t) return t;
  const desc = String(task?.taskDescription || '').trim();
  return desc.split(/\r?\n/)[0]?.slice(0, 140) || 'Untitled task';
}
