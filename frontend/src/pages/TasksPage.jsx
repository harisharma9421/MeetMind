import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownToLine,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  Kanban,
  List,
  ListTodo,
  Plus,
  Search,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { PriorityBadge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { FormField, inputClassName } from '../components/ui/FormField';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const STATUSES = ['Pending', 'In Progress', 'Completed'];

export function TasksPage({ initialView = 'list' }) {
  const { activeWorkspaceId, canEdit } = useWorkspace();
  const toast = useToast();

  const [view, setView] = useState(initialView);
  const [data, setData] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [filters, setFilters] = useState({ status: '', assignee: '', meetingId: '', search: '' });
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  const load = useCallback(async () => {
    try {
      const cleanParams = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
      const [itemsRes, mRes] = await Promise.all([
        api.get('/action-items', { params: cleanParams }),
        api.get('/meetings'),
      ]);
      setData(itemsRes.data);
      setMeetings(mRes.data.meetings || []);
      setError('');
    } catch (err) {
      setError(messageOf(err));
    }
  }, [activeWorkspaceId, filters]);

  useEffect(() => {
    const timer = setTimeout(load, 180);
    return () => clearTimeout(timer);
  }, [load]);

  async function updateStatus(task, status) {
    try {
      await api.put(`/action-items/${task.id}`, { ...task, status });
      toast?.success(`Task marked "${status}".`);
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function saveEdit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api.put(`/action-items/${editing.id}`, Object.fromEntries(new FormData(event.currentTarget).entries()));
      setEditing(null);
      toast?.success('Action item updated.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function createItem(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/action-items', Object.fromEntries(new FormData(event.currentTarget).entries()));
      setCreating(false);
      toast?.success('Action item created.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.delete(`/action-items/${deleteTarget.id}`);
      toast?.success('Action item deleted.');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function exportCsv() {
    try {
      const { data: blob } = await api.get('/action-items/export', {
        params: Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && k !== 'search')),
        responseType: 'blob',
      });
      downloadBlob(blob, 'meetmind-action-items.csv');
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  const items = data?.actionItems || [];
  const pendingCount = items.filter((x) => x.status === 'Pending').length;
  const progressCount = items.filter((x) => x.status === 'In Progress').length;
  const doneCount = items.filter((x) => x.status === 'Completed').length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="EXECUTION & ACCOUNTABILITY"
        title="Action items"
        description="Track commitments across List, Kanban, and Calendar views."
        action={
          <>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
              {[
                { key: 'list', label: 'List', icon: List },
                { key: 'kanban', label: 'Kanban', icon: Kanban },
                { key: 'calendar', label: 'Calendar', icon: CalendarDays },
              ].map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    view === key ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon size={13} /> {label}
                </button>
              ))}
            </div>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!items.length}>
              <ArrowDownToLine size={14} /> Export CSV
            </Button>
            {canEdit && (
              <Button size="sm" onClick={() => setCreating(true)} disabled={!meetings.length}>
                <Plus size={14} /> Add task
              </Button>
            )}
          </>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="px-4 py-3 flex items-center gap-3">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
          <div>
            <div className="font-mono-metric text-lg font-bold text-slate-900">{data ? pendingCount : '—'}</div>
            <div className="text-[11px] text-slate-500">Pending</div>
          </div>
        </Card>
        <Card className="px-4 py-3 flex items-center gap-3">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
          <div>
            <div className="font-mono-metric text-lg font-bold text-slate-900">{data ? progressCount : '—'}</div>
            <div className="text-[11px] text-slate-500">In progress</div>
          </div>
        </Card>
        <Card className="px-4 py-3 flex items-center gap-3">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          <div>
            <div className="font-mono-metric text-lg font-bold text-slate-900">{data ? doneCount : '—'}</div>
            <div className="text-[11px] text-slate-500">Completed</div>
          </div>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-3 flex flex-wrap items-center gap-2.5">
        <label className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            placeholder="Search tasks..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </label>
        <select
          aria-label="Filter by status"
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select
          aria-label="Filter by assignee"
          value={filters.assignee}
          onChange={(e) => setFilters((f) => ({ ...f, assignee: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
        >
          <option value="">All assignees</option>
          {(data?.assignees || []).map((a) => <option key={a}>{a}</option>)}
        </select>
        <select
          aria-label="Filter by meeting"
          value={filters.meetingId}
          onChange={(e) => setFilters((f) => ({ ...f, meetingId: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 max-w-[220px]"
        >
          <option value="">All meetings</option>
          {meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select>
      </Card>

      {!data ? (
        <Card><TableSkeleton rows={5} /></Card>
      ) : !items.length ? (
        <Card>
          <EmptyState
            icon={ListTodo}
            title="No action items found"
            description="Adjust your filters or generate a meeting summary to extract tasks."
            action={
              canEdit && meetings.length > 0 && (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus size={14} /> Add task
                </Button>
              )
            }
          />
        </Card>
      ) : view === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          {STATUSES.map((colStatus) => {
            const colItems = items.filter((t) => t.status === colStatus);
            return (
              <div key={colStatus} className="rounded-xl border border-slate-200 bg-slate-100/70 p-3 space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-slate-700">{colStatus}</span>
                  <span className="font-mono-metric text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white text-slate-600 border border-slate-200">
                    {colItems.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colItems.map((task) => (
                    <Card key={task.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <PriorityBadge priority={task.priority} />
                        {canEdit && (
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => setEditing(task)} aria-label="Edit task" className="p-1 text-slate-400 hover:text-indigo-600 cursor-pointer">
                              <Settings size={13} />
                            </button>
                            <button type="button" onClick={() => setDeleteTarget(task)} aria-label="Delete task" className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer">
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-900 leading-snug">{task.taskDescription}</p>
                      <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                        <span className="truncate">{task.assignedTo}</span>
                        <span className="font-mono-metric shrink-0">{task.deadline}</span>
                      </div>
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <Link to={`/meeting/${task.meetingId}`} className="text-[11px] text-indigo-600 hover:underline truncate">
                          {task.meetingTitle}
                        </Link>
                        {canEdit && (
                          <select
                            aria-label="Move status"
                            value={task.status}
                            onChange={(e) => updateStatus(task, e.target.value)}
                            className="text-[11px] rounded border border-slate-200 px-1.5 py-0.5 bg-white"
                          >
                            {STATUSES.map((s) => <option key={s}>{s}</option>)}
                          </select>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : view === 'calendar' ? (
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Action item deadline schedule</h2>
          <div className="divide-y divide-slate-100">
            {items
              .slice()
              .sort((a, b) => (a.deadlineDate || '9999-12-31').localeCompare(b.deadlineDate || '9999-12-31'))
              .map((task) => (
                <div key={task.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono-metric text-xs font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 shrink-0">
                      {task.deadlineDate ? dateLabel(task.deadlineDate) : task.deadline || 'Unscheduled'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{task.taskDescription}</p>
                      <p className="text-[11px] text-slate-500">
                        {task.assignedTo} · <Link to={`/meeting/${task.meetingId}`} className="text-indigo-600 hover:underline">{task.meetingTitle}</Link>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <PriorityBadge priority={task.priority} />
                    <span className="text-xs font-medium text-slate-600">{task.status}</span>
                  </div>
                </div>
              ))}
          </div>
        </Card>
      ) : (
        <Card className="divide-y divide-slate-100">
          {items.map((task) => (
            <div key={task.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/50">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => updateStatus(task, task.status === 'Completed' ? 'Pending' : 'Completed')}
                  aria-label="Toggle task completion"
                  className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer ${
                    task.status === 'Completed'
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-transparent hover:border-indigo-500'
                  }`}
                >
                  <Check size={12} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-semibold ${task.status === 'Completed' ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                    {task.taskDescription}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                    <span className="inline-flex items-center gap-1"><Users size={12} /> {task.assignedTo}</span>
                    <span className="inline-flex items-center gap-1"><Clock3 size={12} /> {task.deadline}</span>
                    <Link to={`/meeting/${task.meetingId}`} className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                      {task.meetingTitle} <ArrowRight size={11} />
                    </Link>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <PriorityBadge priority={task.priority} />
                {canEdit && (
                  <>
                    <select
                      aria-label="Task status"
                      value={task.status}
                      onChange={(e) => updateStatus(task, e.target.value)}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                    >
                      {STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                    <button type="button" onClick={() => setEditing(task)} aria-label="Edit task" className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer">
                      <Settings size={15} />
                    </button>
                    <button type="button" onClick={() => setDeleteTarget(task)} aria-label="Delete task" className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer">
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}

      {editing && (
        <Modal title="Edit action item" onClose={() => setEditing(null)}>
          <form className="space-y-4" onSubmit={saveEdit}>
            <FormField label="Task">
              <input name="taskDescription" defaultValue={editing.taskDescription} required className={inputClassName} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Assigned to">
                <input name="assignedTo" defaultValue={editing.assignedTo} className={inputClassName} />
              </FormField>
              <FormField label="Priority">
                <input name="priority" defaultValue={editing.priority} className={inputClassName} />
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Deadline">
                <input name="deadline" defaultValue={editing.deadline} className={inputClassName} />
              </FormField>
              <FormField label="Status">
                <select name="status" defaultValue={editing.status} className={inputClassName}>
                  {STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </FormField>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" loading={busy}>Save changes</Button>
            </div>
          </form>
        </Modal>
      )}

      {creating && (
        <Modal title="Add an action item" onClose={() => setCreating(false)}>
          <form className="space-y-4" onSubmit={createItem}>
            <FormField label="Meeting">
              <select name="meetingId" required defaultValue="" className={inputClassName}>
                <option value="" disabled>Choose a meeting</option>
                {meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </FormField>
            <FormField label="Task">
              <input name="taskDescription" required maxLength={1000} placeholder="What needs to get done?" className={inputClassName} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Assigned to" optional>
                <input name="assignedTo" placeholder="Not specified" className={inputClassName} />
              </FormField>
              <FormField label="Priority" optional>
                <input name="priority" placeholder="Low / Medium / High" className={inputClassName} />
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Deadline" optional>
                <input name="deadline" placeholder="e.g. Friday" className={inputClassName} />
              </FormField>
              <FormField label="Deadline date" optional>
                <input name="deadlineDate" type="date" className={inputClassName} />
              </FormField>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit" loading={busy}><Plus size={14} /> Add task</Button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete action item?"
        description={`Delete "${deleteTarget?.taskDescription}"?`}
        confirmLabel="Delete task"
        loading={busy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
