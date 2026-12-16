import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Plus,
  Settings,
  User2,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { PriorityBadge } from '../ui/Badge';
import { dateLabel } from '../../utils/format';
import {
  displayAssignee,
  isOverdueTask,
  localDateKey,
  normalizeTaskStatus,
  statusLabel,
  taskDateKey,
  taskTitle,
} from '../../utils/tasks';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function buildMonthCells(year, month) {
  const firstOfMonth = new Date(year, month, 1);
  const startDay = firstOfMonth.getDay();
  const gridStart = new Date(year, month, 1 - startDay);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      date: cellDate,
      key: localDateKey(cellDate),
      dayNum: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === month && cellDate.getFullYear() === year,
    });
  }
  return cells;
}

export function CalendarView({
  items = [],
  canEdit = false,
  onOpenTask,
  onToggleComplete,
  onCreateTaskForDate,
}) {
  const todayKey = localDateKey(new Date());
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);

  const cells = useMemo(() => buildMonthCells(cursor.year, cursor.month), [cursor.year, cursor.month]);

  const { byDate, unscheduled } = useMemo(() => {
    const map = {};
    const unsched = [];
    for (const task of items) {
      const k = taskDateKey(task);
      if (!k) {
        unsched.push(task);
      } else {
        if (!map[k]) map[k] = [];
        map[k].push(task);
      }
    }
    return { byDate: map, unscheduled: unsched };
  }, [items]);

  const selectedTasks = byDate[selectedDateKey] || [];
  const selectedPending = selectedTasks.filter((t) => normalizeTaskStatus(t.status) !== 'done').length;
  const selectedCompleted = selectedTasks.length - selectedPending;

  const monthTitle = new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  function shiftMonth(delta) {
    setCursor((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }

  function jumpToToday() {
    const now = new Date();
    setCursor({ year: now.getFullYear(), month: now.getMonth() });
    setSelectedDateKey(localDateKey(now));
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Left 8-col Monthly Grid */}
      <Card className="xl:col-span-8 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="font-headline text-base font-bold text-slate-900 min-w-[160px]">{monthTitle}</h2>
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="p-1.5 text-slate-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <Button variant="secondary" size="sm" onClick={jumpToToday}>
              Today
            </Button>
          </div>
          <span className="text-xs text-slate-500">
            {items.length - unscheduled.length} scheduled · {unscheduled.length} unscheduled
          </span>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 border-b border-slate-200 pb-2 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {WEEKDAYS.map((day) => (
                <div key={day}>{day}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 border-l border-slate-200">
              {cells.map((cell) => {
                const dayTasks = byDate[cell.key] || [];
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDateKey;

                return (
                  <div
                    key={cell.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedDateKey(cell.key)}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedDateKey(cell.key)}
                    aria-label={`Select ${cell.key}, ${dayTasks.length} tasks`}
                    className={`min-h-[104px] border-r border-b border-slate-200 p-1.5 text-left transition-colors cursor-pointer flex flex-col gap-1 ${
                      isSelected
                        ? 'bg-indigo-50/55 ring-2 ring-inset ring-indigo-600'
                        : cell.inCurrentMonth
                          ? 'bg-white hover:bg-slate-50/70'
                          : 'bg-slate-50/60 text-slate-400 hover:bg-slate-100/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold ${
                          isToday
                            ? 'bg-indigo-600 text-white'
                            : cell.inCurrentMonth
                              ? 'text-slate-800'
                              : 'text-slate-400'
                        }`}
                      >
                        {cell.dayNum}
                      </span>
                      {dayTasks.length > 0 && (
                        <span className="font-mono-metric text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          {dayTasks.length}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 flex-1 overflow-hidden">
                      {dayTasks.slice(0, 3).map((task) => {
                        const done = normalizeTaskStatus(task.status) === 'done';
                        const overdue = isOverdueTask(task, todayKey);
                        return (
                          <button
                            key={task.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDateKey(cell.key);
                              onOpenTask?.(task);
                            }}
                            className={`w-full text-left px-1.5 py-0.5 rounded text-[10px] font-medium truncate border flex items-center gap-1 cursor-pointer ${
                              done
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 line-through opacity-80'
                                : overdue
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-indigo-50/80 text-indigo-800 border-indigo-200/70 hover:bg-indigo-100/80'
                            }`}
                          >
                            {done && <Check size={9} className="shrink-0" />}
                            {overdue && !done && <AlertCircle size={9} className="shrink-0" />}
                            <span className="truncate">{taskTitle(task)}</span>
                          </button>
                        );
                      })}
                      {dayTasks.length > 3 && (
                        <span className="block text-[10px] font-semibold text-indigo-600 px-1">
                          +{dayTasks.length - 3} more
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      {/* Right 4-col Date Side Panel & Unscheduled Tasks */}
      <div className="xl:col-span-4 space-y-5">
        <Card className="p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">Selected date</span>
              <h3 className="text-sm font-bold text-slate-900">
                {dateLabel(selectedDateKey, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedTasks.length} scheduled · {selectedPending} pending · {selectedCompleted} done
              </p>
            </div>
            {canEdit && (
              <Button size="sm" onClick={() => onCreateTaskForDate?.(selectedDateKey)}>
                <Plus size={13} /> Add
              </Button>
            )}
          </div>

          {selectedTasks.length ? (
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-0.5">
              {selectedTasks.map((task) => {
                const done = normalizeTaskStatus(task.status) === 'done';
                const overdue = isOverdueTask(task, todayKey);
                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2 hover:border-indigo-300 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => onToggleComplete?.(task)}
                            aria-label={done ? 'Mark task backlog' : 'Mark task done'}
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                              done
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 bg-white hover:border-indigo-500'
                            }`}
                          >
                            {done && <Check size={10} />}
                          </button>
                        )}
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenTask?.(task)}
                            className={`text-left text-xs font-semibold hover:text-indigo-700 cursor-pointer ${
                              done ? 'line-through text-slate-400' : 'text-slate-900'
                            }`}
                          >
                            {taskTitle(task)}
                          </button>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-1">
                            <span className="inline-flex items-center gap-1"><User2 size={11} /> {displayAssignee(task)}</span>
                            <span className="font-medium text-slate-700">{statusLabel(task.status)}</span>
                            {overdue && <span className="text-rose-600 font-semibold">Overdue</span>}
                          </div>
                        </div>
                      </div>
                      <PriorityBadge priority={task.priority} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-200/70">
                      <Link to={`/meeting/${task.meetingId}`} className="text-indigo-600 hover:underline truncate">
                        {task.meetingTitle}
                      </Link>
                      <button
                        type="button"
                        onClick={() => onOpenTask?.(task)}
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-indigo-600 font-medium cursor-pointer shrink-0"
                      >
                        <Settings size={11} /> Edit
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center space-y-2">
              <CalendarDays size={20} className="mx-auto text-slate-400" />
              <p className="text-xs font-medium text-slate-600">No tasks scheduled for this date.</p>
              {canEdit && (
                <Button size="sm" variant="secondary" onClick={() => onCreateTaskForDate?.(selectedDateKey)}>
                  <Plus size={13} /> Create Task
                </Button>
              )}
            </div>
          )}
        </Card>

        {/* Separate Unscheduled Tasks Section */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Unscheduled tasks</h3>
              <p className="text-[11px] text-slate-500">Approved tasks without a due date</p>
            </div>
            <span className="font-mono-metric text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              {unscheduled.length}
            </span>
          </div>

          {unscheduled.length ? (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
              {unscheduled.map((task) => (
                <div
                  key={task.id}
                  onClick={() => onOpenTask?.(task)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onOpenTask?.(task)}
                  className="rounded-lg border border-slate-200 bg-white p-2.5 hover:border-indigo-300 cursor-pointer space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-800 line-clamp-1">{taskTitle(task)}</p>
                    <PriorityBadge priority={task.priority} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate">{displayAssignee(task)}</span>
                    <span className="inline-flex items-center gap-1 text-indigo-600 font-medium shrink-0">
                      <Clock3 size={10} /> Set date
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">All approved tasks have due dates.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
