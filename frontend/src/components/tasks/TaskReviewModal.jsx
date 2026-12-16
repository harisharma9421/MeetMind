import { useEffect, useState } from 'react';
import { CheckSquare, Clock3, Play, Sparkles, Square, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';
import { inputClassName } from '../ui/FormField';
import { formatMs } from '../../utils/format';
import { taskDateKey, taskTitle } from '../../utils/tasks';

export function TaskReviewModal({
  open,
  meetingTitle,
  initialDrafts = [],
  participants = [],
  members = [],
  busy = false,
  onClose,
  onSaveDrafts,
  onDiscardDraft,
  onApproveSelected,
  onSeekTimestamp,
}) {
  const [drafts, setDrafts] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmOpen(false);
      return;
    }
    const mapped = initialDrafts.map((d) => ({
      ...d,
      title: taskTitle(d),
      taskDescription: d.taskDescription || '',
      assignedTo: d.assignedTo && d.assignedTo !== 'Not specified' ? d.assignedTo : '',
      priority: d.priority || 'Not specified',
      deadlineDate: taskDateKey(d),
      deadline: d.deadline && d.deadline !== 'Not specified' ? d.deadline : '',
    }));
    setDrafts(mapped);
    setSelectedIds(new Set(mapped.map((d) => d.id)));
  }, [open, initialDrafts]);

  if (!open) return null;

  const ownerSuggestions = [...new Set([
    ...participants,
    ...members.map((m) => m.name).filter(Boolean),
  ])];

  const allSelected = drafts.length > 0 && selectedIds.size === drafts.length;

  function toggleAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(drafts.map((d) => d.id)));
    }
  }

  function toggleOne(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updateField(id, key, val) {
    setDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, [key]: val } : d)),
    );
  }

  function toPayload(list) {
    return list.map((d) => ({
      id: d.id,
      title: String(d.title || '').trim() || String(d.taskDescription || '').trim().slice(0, 160),
      taskDescription: String(d.taskDescription || '').trim() || String(d.title || '').trim(),
      assignedTo: String(d.assignedTo || '').trim() || 'Not specified',
      priority: d.priority || 'Not specified',
      deadlineDate: d.deadlineDate || null,
      deadline: String(d.deadline || '').trim() || (d.deadlineDate || 'Not specified'),
    }));
  }

  const selectedDrafts = drafts.filter((d) => selectedIds.has(d.id));

  return (
    <>
      <Modal
        title={`Review extracted tasks (${drafts.length})`}
        subtitle={`Verify owners, due dates, and wording from "${meetingTitle}" before publishing to Kanban.`}
        onClose={onClose}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-indigo-700 cursor-pointer"
            >
              {allSelected ? <CheckSquare size={15} className="text-indigo-600" /> : <Square size={15} className="text-slate-400" />}
              {allSelected ? 'Deselect all' : 'Select all'}
              <span className="font-mono-metric text-[11px] text-slate-500">
                ({selectedIds.size} of {drafts.length} selected)
              </span>
            </button>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Sparkles size={12} className="text-indigo-600" />
              Unapproved drafts stay hidden from Kanban, Calendar, and Analytics.
            </span>
          </div>

          <datalist id="review-assignee-suggestions">
            {ownerSuggestions.map((n) => <option key={n} value={n} />)}
          </datalist>

          {drafts.length ? (
            <div className="space-y-3 max-h-[52vh] overflow-y-auto pr-1">
              {drafts.map((draft) => {
                const checked = selectedIds.has(draft.id);
                const missingOwner = !String(draft.assignedTo || '').trim();
                const missingDate = !draft.deadlineDate;

                return (
                  <div
                    key={draft.id}
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      checked ? 'border-indigo-200 bg-indigo-50/25' : 'border-slate-200 bg-slate-50/40 opacity-80'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleOne(draft.id)}
                        aria-label={`Select task ${draft.title}`}
                        className="mt-1 cursor-pointer shrink-0"
                      >
                        {checked ? (
                          <CheckSquare size={17} className="text-indigo-600" />
                        ) : (
                          <Square size={17} className="text-slate-400" />
                        )}
                      </button>

                      <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-2.5">
                        <div className="md:col-span-6 space-y-1.5">
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Task title
                          </label>
                          <input
                            value={draft.title}
                            onChange={(e) => updateField(draft.id, 'title', e.target.value)}
                            maxLength={240}
                            className={inputClassName}
                          />
                        </div>

                        <div className="md:col-span-2 space-y-1.5">
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Priority
                          </label>
                          <select
                            value={draft.priority}
                            onChange={(e) => updateField(draft.id, 'priority', e.target.value)}
                            className={inputClassName}
                          >
                            <option value="Not specified">Unspecified</option>
                            <option value="Low">Low</option>
                            <option value="Medium">Medium</option>
                            <option value="High">High</option>
                            <option value="Urgent">Urgent</option>
                          </select>
                        </div>

                        <div className="md:col-span-2 space-y-1.5">
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Assignee {missingOwner && <span className="text-amber-600">· review</span>}
                          </label>
                          <input
                            list="review-assignee-suggestions"
                            value={draft.assignedTo}
                            onChange={(e) => updateField(draft.id, 'assignedTo', e.target.value)}
                            placeholder="Unassigned"
                            className={inputClassName}
                          />
                        </div>

                        <div className="md:col-span-2 space-y-1.5">
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Due date {missingDate && <span className="text-amber-600">· optional</span>}
                          </label>
                          <input
                            type="date"
                            value={draft.deadlineDate}
                            onChange={(e) => updateField(draft.id, 'deadlineDate', e.target.value)}
                            className={inputClassName}
                          />
                        </div>

                        <div className="md:col-span-12 space-y-1.5">
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Details
                          </label>
                          <textarea
                            rows={2}
                            value={draft.taskDescription}
                            onChange={(e) => updateField(draft.id, 'taskDescription', e.target.value)}
                            maxLength={1000}
                            className={inputClassName}
                          />
                        </div>

                        {draft.evidenceQuote && (
                          <div className="md:col-span-12 flex items-center gap-2 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600">
                            {draft.startMs !== null && draft.startMs !== undefined && (
                              <button
                                type="button"
                                onClick={() => onSeekTimestamp?.(draft.startMs / 1000)}
                                className="inline-flex items-center gap-1 font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 shrink-0 cursor-pointer"
                              >
                                <Play size={9} /> {formatMs(draft.startMs)}
                              </button>
                            )}
                            <span className="italic truncate">"{draft.evidenceQuote}"</span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          await onDiscardDraft?.(draft.id);
                          setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            next.delete(draft.id);
                            return next;
                          });
                        }}
                        aria-label="Discard draft"
                        title="Discard draft"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-slate-500">
              All extracted suggestions for this meeting have already been reviewed or discarded.
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Close
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={busy}
                disabled={!drafts.length}
                onClick={() => onSaveDrafts?.(toPayload(drafts))}
              >
                <Clock3 size={14} /> Save drafts
              </Button>
              <Button
                size="sm"
                disabled={busy || selectedDrafts.length === 0}
                onClick={() => setConfirmOpen(true)}
              >
                Continue to approval ({selectedDrafts.length})
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        tone="warning"
        title="Add tasks to Kanban board?"
        description={`You have reviewed and selected ${selectedDrafts.length} task${selectedDrafts.length === 1 ? '' : 's'}. Would you like to add these tasks to your Kanban board, Action Items list, and Calendar?`}
        confirmLabel="Yes, Add Tasks"
        cancelLabel="No, Keep as Drafts"
        loading={busy}
        onCancel={async () => {
          setConfirmOpen(false);
          await onSaveDrafts?.(toPayload(drafts));
        }}
        onConfirm={async () => {
          await onApproveSelected?.(toPayload(selectedDrafts));
          setConfirmOpen(false);
        }}
      />
    </>
  );
}
