import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertCircle,
  CalendarDays,
  GripVertical,
  Plus,
  Sparkles,
  User2,
} from 'lucide-react';
import { PriorityBadge } from '../ui/Badge';
import {
  KANBAN_COLUMNS,
  displayAssignee,
  displayDeadline,
  isOverdueTask,
  normalizeTaskStatus,
  taskTitle,
} from '../../utils/tasks';

function TaskCardContent({ task, dragging = false }) {
  const overdue = isOverdueTask(task);
  const title = taskTitle(task);
  const fullDesc = String(task.taskDescription || '').trim();
  const showSubtitle = fullDesc && fullDesc !== title;

  return (
    <div
      className={`rounded-xl border bg-white p-3.5 transition-shadow ${
        dragging
          ? 'border-indigo-400 shadow-lg ring-2 ring-indigo-500/20 rotate-[0.5deg]'
          : 'border-slate-200 hover:border-indigo-300 shadow-2xs'
      }`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <PriorityBadge priority={task.priority} />
          {task.aiGenerated && (
            <span
              title="AI-extracted task"
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"
            >
              <Sparkles size={10} /> AI
            </span>
          )}
          {overdue && (
            <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
              <AlertCircle size={10} /> Overdue
            </span>
          )}
        </div>
        <GripVertical size={14} className="text-slate-300 shrink-0 mt-0.5" />
      </div>

      <h3 className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2">
        {title}
      </h3>
      {showSubtitle && (
        <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-relaxed">
          {fullDesc}
        </p>
      )}

      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 text-slate-600 min-w-0 truncate">
          <User2 size={11} className="text-slate-400 shrink-0" />
          <span className="truncate">{displayAssignee(task)}</span>
        </span>
        <span
          className={`inline-flex items-center gap-1 font-mono-metric shrink-0 ${
            overdue ? 'text-rose-600 font-semibold' : 'text-slate-500'
          }`}
        >
          <CalendarDays size={11} />
          {displayDeadline(task)}
        </span>
      </div>

      {task.meetingTitle && (
        <div className="mt-2 truncate">
          <Link
            to={`/meeting/${task.meetingId}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="text-[11px] font-medium text-indigo-600 hover:underline truncate inline-block max-w-full"
          >
            {task.meetingTitle}
          </Link>
        </div>
      )}
    </div>
  );
}

function SortableTaskCard({ task, canEdit, onOpenTask }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: !canEdit,
    data: { type: 'task', task },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(canEdit ? listeners : {})}
      onClick={() => onOpenTask?.(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isDragging) {
          onOpenTask?.(task);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Open task ${taskTitle(task)}`}
      className="cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-xl"
    >
      <TaskCardContent task={task} />
    </div>
  );
}

function KanbanColumn({ column, tasks, canEdit, onAddTask, onOpenTask }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${column.key}`,
    data: { type: 'column', status: column.key },
  });

  return (
    <div
      ref={setNodeRef}
      className={`min-w-[270px] flex-1 rounded-2xl border p-3 flex flex-col transition-colors ${
        isOver
          ? 'border-indigo-400 bg-indigo-50/70 ring-2 ring-indigo-500/20'
          : column.columnCls
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${column.dotCls}`} />
          <h2 className="text-xs font-bold text-slate-800 tracking-tight">{column.label}</h2>
          <span className={`font-mono-metric text-[11px] font-semibold px-2 py-0.5 rounded-full border ${column.badgeCls}`}>
            {tasks.length}
          </span>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => onAddTask?.(column.key)}
            aria-label={`Add task to ${column.label}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-indigo-700 hover:bg-white transition-colors cursor-pointer"
          >
            <Plus size={12} /> Add
          </button>
        )}
      </div>

      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2.5 flex-1 max-h-[calc(100vh-310px)] min-h-[160px] overflow-y-auto pr-0.5">
          {tasks.length ? (
            tasks.map((task) => (
              <SortableTaskCard
                key={task.id}
                task={task}
                canEdit={canEdit}
                onOpenTask={onOpenTask}
              />
            ))
          ) : (
            <div className="h-32 rounded-xl border border-dashed border-slate-300/80 bg-white/50 flex flex-col items-center justify-center text-center p-3">
              <p className="text-xs font-medium text-slate-500">No tasks in {column.label}</p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => onAddTask?.(column.key)}
                  className="mt-1.5 text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  + Add task
                </button>
              )}
            </div>
          )}
        </div>
      </SortableContext>
    </div>
  );
}

export function KanbanBoard({
  items = [],
  canEdit = false,
  onMoveTask,
  onAddTask,
  onOpenTask,
}) {
  const [activeTask, setActiveTask] = useState(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const grouped = Object.fromEntries(
    KANBAN_COLUMNS.map((col) => [
      col.key,
      items
        .filter((item) => normalizeTaskStatus(item.status) === col.key)
        .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0)),
    ]),
  );

  function handleDragStart(event) {
    const task = items.find((t) => t.id === event.active.id);
    setActiveTask(task || null);
  }

  function handleDragEnd(event) {
    setActiveTask(null);
    const { active, over } = event;
    if (!over || !canEdit) return;

    const dragged = items.find((t) => t.id === active.id);
    if (!dragged) return;

    const overId = String(over.id);
    let targetStatus = normalizeTaskStatus(dragged.status);
    let targetList = [];

    if (overId.startsWith('column:')) {
      targetStatus = overId.replace('column:', '');
      targetList = grouped[targetStatus].filter((t) => t.id !== dragged.id);
      const lastPos = targetList.length ? Number(targetList[targetList.length - 1].position || 0) : 0;
      const newPosition = lastPos + 1000;
      if (targetStatus === normalizeTaskStatus(dragged.status) && targetList.length === grouped[targetStatus].length - 1 && dragged.position === lastPos) {
        return;
      }
      onMoveTask?.(dragged, targetStatus, newPosition);
      return;
    }

    const overTask = items.find((t) => t.id === overId);
    if (!overTask) return;

    targetStatus = normalizeTaskStatus(overTask.status);
    targetList = grouped[targetStatus].filter((t) => t.id !== dragged.id);
    const overIdx = targetList.findIndex((t) => t.id === overTask.id);
    const insertIdx = overIdx === -1 ? targetList.length : overIdx;

    const prevPos = insertIdx > 0 ? Number(targetList[insertIdx - 1].position || 0) : null;
    const nextPos = insertIdx < targetList.length ? Number(targetList[insertIdx].position || 0) : null;

    let newPosition;
    if (prevPos !== null && nextPos !== null) {
      newPosition = (prevPos + nextPos) / 2;
    } else if (prevPos !== null) {
      newPosition = prevPos + 1000;
    } else if (nextPos !== null) {
      newPosition = nextPos - 500;
    } else {
      newPosition = 1000;
    }

    if (dragged.id === overTask.id) return;
    onMoveTask?.(dragged, targetStatus, newPosition);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveTask(null)}
    >
      <div className="flex gap-4 overflow-x-auto pb-2 items-stretch">
        {KANBAN_COLUMNS.map((col) => (
          <KanbanColumn
            key={col.key}
            column={col}
            tasks={grouped[col.key] || []}
            canEdit={canEdit}
            onAddTask={onAddTask}
            onOpenTask={onOpenTask}
          />
        ))}
      </div>

      <DragOverlay>
        {activeTask ? (
          <div className="w-[290px]">
            <TaskCardContent task={activeTask} dragging />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
