import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CalendarDays,
  Clock3,
  FileText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { PriorityBadge } from '../ui/Badge';
import { FormField, inputClassName } from '../ui/FormField';
import { dateTimeLabel, formatMs } from '../../utils/format';
import {
  KANBAN_COLUMNS,
  isOverdueTask,
  normalizeTaskStatus,
  taskDateKey,
  taskTitle,
} from '../../utils/tasks';

export function TaskDetailDrawer({
  task,
  members = [],
  canEdit = false,
  busy = false,
  onClose,
  onSave,
  onDelete,
}) {
  const [title, setTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [priority, setPriority] = useState('Not specified');
  const [status, setStatus] = useState('backlog');
  const [assignedTo, setAssignedTo] = useState('');
  const [deadlineDate, setDeadlineDate] = useState('');
  const [deadline, setDeadline] = useState('');

  useEffect(() => {
    if (!task) return;
    setTitle(taskTitle(task));
    setTaskDescription(task.taskDescription || '');
    setPriority(task.priority || 'Not specified');
    setStatus(normalizeTaskStatus(task.status));
    setAssignedTo(
      task.assignedTo && task.assignedTo !== 'Not specified' ? task.assignedTo : '',
    );
    setDeadlineDate(taskDateKey(task));
    setDeadline(
      task.deadline && task.deadline !== 'Not specified' ? task.deadline : '',
    );
  }, [task]);

  useEffect(() => {
    if (!task) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [task, onClose]);

  if (!task) return null;

  const overdue = isOverdueTask(task);
  const memberNames = [...new Set(members.map((m) => m.name).filter(Boolean))];

  function submit(e) {
    e.preventDefault();
    if (!canEdit) return;
    const finalDeadlineDate = deadlineDate || null;
    const finalDeadline = deadline.trim() || (finalDeadlineDate || 'Not specified');
    onSave?.(task.id, {
      title: title.trim() || taskDescription.trim().slice(0, 160),
      taskDescription: taskDescription.trim() || title.trim(),
      priority: priority || 'Not specified',
      status,
      assignedTo: assignedTo.trim() || 'Not specified',
      deadline: finalDeadline,
      deadlineDate: finalDeadlineDate,
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Task details"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <aside className="w-full max-w-lg bg-white border-l border-slate-200 shadow-2xl h-full flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <PriorityBadge priority={task.priority} />
              {task.aiGenerated && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  <Sparkles size={10} /> AI-extracted
                </span>
              )}
              {overdue && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                  Overdue
                </span>
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 truncate">Task details</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex-1 overflow-y-auto p-5 space-y-4">
          <FormField label="Task title">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!canEdit}
              required
              maxLength={240}
              className={inputClassName}
            />
          </FormField>

          <FormField label="Description">
            <textarea
              rows={3}
              value={taskDescription}
              onChange={(e) => setTaskDescription(e.target.value)}
              disabled={!canEdit}
              required
              maxLength={1000}
              className={inputClassName}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField label="Workflow status">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                disabled={!canEdit}
                className={inputClassName}
              >
                {KANBAN_COLUMNS.map((col) => (
                  <option key={col.key} value={col.key}>{col.label}</option>
                ))}
              </select>
            </FormField>

            <FormField label="Priority">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                disabled={!canEdit}
                className={inputClassName}
              >
                <option value="Not specified">Not specified</option>
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </FormField>

            <FormField label="Assignee" hint="Leave blank for Unassigned">
              <input
                list="drawer-assignee-list"
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                disabled={!canEdit}
                placeholder="Unassigned"
                maxLength={120}
                className={inputClassName}
              />
              <datalist id="drawer-assignee-list">
                {memberNames.map((n) => <option key={n} value={n} />)}
              </datalist>
            </FormField>

            <FormField label="Due date" hint="Calendar sync date">
              <div className="flex gap-1.5">
                <input
                  type="date"
                  value={deadlineDate}
                  onChange={(e) => {
                    setDeadlineDate(e.target.value);
                    if (!deadline || deadline === 'Not specified' || /^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
                      setDeadline(e.target.value);
                    }
                  }}
                  disabled={!canEdit}
                  className={inputClassName}
                />
                {canEdit && deadlineDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeadlineDate('');
                      if (/^\d{4}-\d{2}-\d{2}$/.test(deadline)) setDeadline('');
                    }}
                    className="px-2 text-[11px] font-medium text-slate-500 hover:text-slate-800 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </FormField>
          </div>

          <FormField label="Spoken / display deadline" optional>
            <input
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              disabled={!canEdit}
              placeholder="No due date"
              maxLength={120}
              className={inputClassName}
            />
          </FormField>

          {/* Source Meeting & Transcript Evidence */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <FileText size={13} className="text-indigo-600" /> Source meeting &amp; evidence
              </span>
              {task.meetingId && (
                <Link
                  to={`/meeting/${task.meetingId}`}
                  onClick={onClose}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  Open meeting <ArrowUpRight size={12} />
                </Link>
              )}
            </div>
            <p className="text-xs font-medium text-slate-900">{task.meetingTitle || 'Meeting'}</p>
            {task.evidenceQuote ? (
              <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2 text-xs text-slate-700 space-y-1">
                {task.startMs !== null && task.startMs !== undefined && (
                  <Link
                    to={`/meeting/${task.meetingId}?t=${Math.floor(task.startMs / 1000)}`}
                    onClick={onClose}
                    className="inline-flex items-center gap-1 font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                  >
                    <Clock3 size={10} /> {formatMs(task.startMs)}
                  </Link>
                )}
                <p className="italic leading-relaxed">"{task.evidenceQuote}"</p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                No direct transcript quote linked — click "Open meeting" to review full transcript context.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 text-[11px] text-slate-500 pt-1">
            <div className="inline-flex items-center gap-1.5">
              <CalendarDays size={12} /> Created: {dateTimeLabel(task.createdAt)}
            </div>
            <div className="inline-flex items-center gap-1.5">
              <Clock3 size={12} /> Updated: {dateTimeLabel(task.updatedAt)}
            </div>
          </div>

          {canEdit && (
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => onDelete?.(task)}
              >
                <Trash2 size={14} /> Delete task
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" loading={busy}>
                  Save changes
                </Button>
              </div>
            </div>
          )}
        </form>
      </aside>
    </div>
  );
}
