import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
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
import { KanbanBoard } from '../components/tasks/KanbanBoard';
import { CalendarView } from '../components/tasks/CalendarView';
import { TaskDetailDrawer } from '../components/tasks/TaskDetailDrawer';
import {
  KANBAN_COLUMNS,
  displayAssignee,
  displayDeadline,
  isOverdueTask,
  normalizeTaskStatus,
  taskTitle,
} from '../utils/tasks';

const VIEW_ROUTES = {
  list: '/tasks',
  kanban: '/kanban',
  calendar: '/calendar',
};

export function TasksPage({ initialView = 'list' }) {
  const { activeWorkspaceId, canEdit } = useWorkspace();
  const navigate = useNavigate();
  const toast = useToast();

  const [view, setView] = useState(initialView);
  const [data, setData] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [filters, setFilters] = useState({
    status: '',
    priority: '',
    assignee: '',
    meetingId: '',
    due: '',
    search: '',
  });
  const [error, setError] = useState('');
  const [activeTask, setActiveTask] = useState(null);
  const [creatingOpts, setCreatingOpts] = useState(null);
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
    const timer = setTimeout(load, 150);
    return () => clearTimeout(timer);
  }, [load]);

  function switchView(nextView) {
    setView(nextView);
    if (VIEW_ROUTES[nextView]) {
      navigate(VIEW_ROUTES[nextView]);
    }
  }

  async function moveOrUpdateStatus(task, nextStatus, nextPosition = null) {
    const previousItems = data?.actionItems || [];
    const normalizedStatus = normalizeTaskStatus(nextStatus);
    const optimisticPosition = nextPosition !== null ? nextPosition : Number(task.position || 0);

    // Optimistic state update
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        actionItems: prev.actionItems.map((it) =>
          it.id === task.id
            ? { ...it, status: normalizedStatus, position: optimisticPosition }
            : it,
        ),
      };
    });

    try {
      await api.patch(`/action-items/${task.id}/move`, {
        status: normalizedStatus,
        ...(nextPosition !== null ? { position: nextPosition } : {}),
      });
      await load();
    } catch (err) {
      // Rollback cleanly on error
      setData((prev) => (prev ? { ...prev, actionItems: previousItems } : prev));
      toast?.error(messageOf(err));
    }
  }

  async function saveDrawerTask(taskId, fields) {
    setBusy(true);
    try {
      await api.put(`/action-items/${taskId}`, fields);
      setActiveTask(null);
      toast?.success('Task updated.');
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
      const form = Object.fromEntries(new FormData(event.currentTarget).entries());
      await api.post('/action-items', {
        ...form,
        deadline: form.deadline || (form.deadlineDate ? form.deadlineDate : 'Not specified'),
      });
      setCreatingOpts(null);
      toast?.success('Task created.');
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
      toast?.success('Task deleted.');
      if (activeTask?.id === deleteTarget.id) setActiveTask(null);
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
  const members = data?.members || [];
  const countByCol = Object.fromEntries(
    KANBAN_COLUMNS.map((c) => [c.key, items.filter((x) => normalizeTaskStatus(x.status) === c.key).length]),
  );

  const pageTitle =
    view === 'kanban'
      ? 'Kanban board'
      : view === 'calendar'
        ? 'Task calendar'
        : 'Action items';

  const pageDesc =
    view === 'kanban'
      ? `${items.length} approved tasks · ${countByCol.done || 0} done`
      : view === 'calendar'
        ? 'Monthly schedule of approved action items synchronized with Kanban.'
        : 'Approved commitments synchronized across List, Kanban, and Calendar.';

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="EXECUTION & ACCOUNTABILITY"
        title={pageTitle}
        description={pageDesc}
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
                  onClick={() => switchView(key)}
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
              <Button size="sm" onClick={() => setCreatingOpts({ status: 'backlog', deadlineDate: '' })} disabled={!meetings.length}>
                <Plus size={14} /> Create Task
              </Button>
            )}
          </>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {KANBAN_COLUMNS.map((col) => (
          <Card key={col.key} className="px-4 py-3 flex items-center gap-3">
            <span className={`w-2.5 h-2.5 rounded-full ${col.dotCls}`} />
            <div>
              <div className="font-mono-metric text-lg font-bold text-slate-900">
                {data ? countByCol[col.key] : '—'}
              </div>
              <div className="text-[11px] text-slate-500">{col.label}</div>
            </div>
          </Card>
        ))}
      </div>

      {/* Compact Filters Toolbar */}
      <Card className="p-3 flex flex-wrap items-center gap-2.5">
        <label className="relative flex-1 min-w-[180px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            placeholder="Search approved tasks..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </label>
        {view === 'list' && (
          <select
            aria-label="Filter by status"
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          >
            <option value="">All statuses</option>
            {KANBAN_COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        )}
        <select
          aria-label="Filter by priority"
          value={filters.priority}
          onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="">All priorities</option>
          <option value="Urgent">Urgent</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>
        <select
          aria-label="Filter by assignee"
          value={filters.assignee}
          onChange={(e) => setFilters((f) => ({ ...f, assignee: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 max-w-[160px]"
        >
          <option value="">All assignees</option>
          {(data?.assignees || []).map((a) => (
            <option key={a} value={a}>{a === 'Not specified' ? 'Unassigned' : a}</option>
          ))}
        </select>
        <select
          aria-label="Filter by meeting"
          value={filters.meetingId}
          onChange={(e) => setFilters((f) => ({ ...f, meetingId: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 max-w-[190px]"
        >
          <option value="">All meetings</option>
          {meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select>
        <select
          aria-label="Filter by due date"
          value={filters.due}
          onChange={(e) => setFilters((f) => ({ ...f, due: e.target.value }))}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="upcoming">Upcoming</option>
          <option value="unscheduled">Unscheduled</option>
        </select>
      </Card>

      {!data ? (
        <Card><TableSkeleton rows={5} /></Card>
      ) : view === 'kanban' ? (
        <KanbanBoard
          items={items}
          canEdit={canEdit}
          onMoveTask={moveOrUpdateStatus}
          onAddTask={(colKey) => setCreatingOpts({ status: colKey, deadlineDate: '' })}
          onOpenTask={(task) => setActiveTask(task)}
        />
      ) : view === 'calendar' ? (
        <CalendarView
          items={items}
          canEdit={canEdit}
          onOpenTask={(task) => setActiveTask(task)}
          onToggleComplete={(task) =>
            moveOrUpdateStatus(task, normalizeTaskStatus(task.status) === 'done' ? 'backlog' : 'done')
          }
          onCreateTaskForDate={(dateStr) => setCreatingOpts({ status: 'backlog', deadlineDate: dateStr })}
        />
      ) : !items.length ? (
        <Card>
          <EmptyState
            icon={ListTodo}
            title="No published action items yet"
            description="Approve extracted AI suggestions inside a meeting or create a task manually."
            action={
              canEdit && meetings.length > 0 && (
                <Button size="sm" onClick={() => setCreatingOpts({ status: 'backlog', deadlineDate: '' })}>
                  <Plus size={14} /> Create Task
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <Card className="divide-y divide-slate-100">
          {items.map((task) => {
            const done = normalizeTaskStatus(task.status) === 'done';
            const overdue = isOverdueTask(task);
            return (
              <div key={task.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => moveOrUpdateStatus(task, done ? 'backlog' : 'done')}
                    aria-label="Toggle task completion"
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer ${
                      done
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-transparent hover:border-indigo-500'
                    }`}
                  >
                    <Check size={12} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setActiveTask(task)}
                        className={`text-left text-sm font-semibold hover:text-indigo-700 cursor-pointer ${
                          done ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {taskTitle(task)}
                      </button>
                      {task.aiGenerated && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                          <Sparkles size={9} /> AI
                        </span>
                      )}
                      {overdue && (
                        <span className="inline-flex items-center rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                          Overdue
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                      <span className="inline-flex items-center gap-1"><Users size={12} /> {displayAssignee(task)}</span>
                      <span className={`inline-flex items-center gap-1 ${overdue ? 'text-rose-600 font-semibold' : ''}`}>
                        <Clock3 size={12} /> {displayDeadline(task)}
                      </span>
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
                        value={normalizeTaskStatus(task.status)}
                        onChange={(e) => moveOrUpdateStatus(task, e.target.value)}
                        className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                      >
                        {KANBAN_COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={() => setActiveTask(task)}
                        aria-label="Edit task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                      >
                        <Settings size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(task)}
                        aria-label="Delete task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </Card>
      )}

      <TaskDetailDrawer
        task={activeTask}
        members={members}
        canEdit={canEdit}
        busy={busy}
        onClose={() => setActiveTask(null)}
        onSave={saveDrawerTask}
        onDelete={(task) => setDeleteTarget(task)}
      />

      {creatingOpts && (
        <Modal title="Create task" onClose={() => setCreatingOpts(null)}>
          <form className="space-y-4" onSubmit={createItem}>
            <FormField label="Source meeting">
              <select name="meetingId" required defaultValue={filters.meetingId || ''} className={inputClassName}>
                <option value="" disabled>Choose a meeting</option>
                {meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </FormField>
            <FormField label="Task title">
              <input name="title" required maxLength={240} placeholder="Concise task title" className={inputClassName} />
            </FormField>
            <FormField label="Description" optional>
              <textarea name="taskDescription" rows={2} maxLength={1000} placeholder="Additional context or acceptance criteria..." className={inputClassName} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Status">
                <select name="status" defaultValue={creatingOpts.status || 'backlog'} className={inputClassName}>
                  {KANBAN_COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </FormField>
              <FormField label="Priority" optional>
                <select name="priority" defaultValue="Not specified" className={inputClassName}>
                  <option value="Not specified">Not specified</option>
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Assignee" optional>
                <input
                  name="assignedTo"
                  list="create-assignee-list"
                  placeholder="Unassigned"
                  maxLength={120}
                  className={inputClassName}
                />
                <datalist id="create-assignee-list">
                  {members.map((m) => <option key={m.id} value={m.name} />)}
                </datalist>
              </FormField>
              <FormField label="Due date" optional>
                <input
                  name="deadlineDate"
                  type="date"
                  defaultValue={creatingOpts.deadlineDate || ''}
                  className={inputClassName}
                />
              </FormField>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCreatingOpts(null)}>Cancel</Button>
              <Button type="submit" loading={busy}><Plus size={14} /> Create task</Button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete task?"
        description={`Delete "${deleteTarget ? taskTitle(deleteTarget) : ''}"? This cannot be undone.`}
        confirmLabel="Delete task"
        loading={busy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
