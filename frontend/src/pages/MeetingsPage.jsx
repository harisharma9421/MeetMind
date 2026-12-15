import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel, formatDuration } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { TableSkeleton } from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';

export function MeetingsPage() {
  const { activeWorkspaceId, projects, canEdit } = useWorkspace();
  const toast = useToast();
  const [searchParams] = useSearchParams();

  const [meetings, setMeetings] = useState(null);
  const [query, setQuery] = useState(() => searchParams.get('search') || '');
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await api.get('/meetings', {
        params: {
          ...(query.trim() ? { search: query.trim() } : {}),
          ...(projectId ? { projectId } : {}),
          ...(status ? { status } : {}),
        },
      });
      setMeetings(data.meetings || []);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [activeWorkspaceId, query, projectId, status]);

  useEffect(() => {
    const timer = setTimeout(load, 220);
    return () => clearTimeout(timer);
  }, [load]);

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/meetings/${deleteTarget.id}`);
      toast?.success(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    {
      key: 'title',
      header: 'Meeting',
      render: (m) => (
        <Link to={`/meeting/${m.id}`} className="flex items-center gap-3 group">
          <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <FileText size={16} />
          </span>
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
              {m.title}
            </div>
            <div className="text-xs text-slate-500">
              {m.projectName ? `${m.projectName} · ` : ''}
              {m.participants?.length ?? 0} participants · {m.actionItemCount ?? 0} tasks
            </div>
          </div>
        </Link>
      ),
    },
    {
      key: 'date',
      header: 'Date & Duration',
      render: (m) => (
        <div>
          <div className="font-mono-metric text-xs text-slate-700">{dateLabel(m.meetingDate)}</div>
          <div className="font-mono-metric text-[11px] text-slate-400">{formatDuration(m.durationSeconds)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusBadge status={m.processingStatus} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      headerClassName: 'text-right',
      cellClassName: 'text-right whitespace-nowrap',
      render: (m) => (
        <div className="inline-flex items-center gap-1">
          <Link
            to={`/meeting/${m.id}`}
            aria-label={`Open ${m.title}`}
            className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50"
          >
            <ArrowRight size={16} />
          </Link>
          {canEdit && (
            <button
              type="button"
              onClick={() => setDeleteTarget(m)}
              aria-label={`Delete ${m.title}`}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="MEETING LIBRARY"
        title="Meetings"
        description="Search conversations, transcripts, decisions, and follow-ups in this workspace."
        action={
          canEdit && (
            <Link to="/recorder">
              <Button>
                <Plus size={16} /> New meeting
              </Button>
            </Link>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <label className="relative flex-1 min-w-[220px] max-w-sm">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search meetings..."
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={14} />
              </button>
            )}
          </label>

          <select
            aria-label="Filter by project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
          >
            <option value="">All statuses</option>
            <option value="completed">Ready</option>
            <option value="transcribed">Transcript ready</option>
            <option value="transcribing">Transcribing</option>
            <option value="summarizing">Summarizing</option>
            <option value="uploaded">Uploaded</option>
            <option value="failed">Needs attention</option>
            <option value="draft">Draft</option>
          </select>
        </div>

        <span className="text-xs font-medium text-slate-500">
          {meetings?.length ?? 0} {meetings?.length === 1 ? 'meeting' : 'meetings'}
        </span>
      </div>

      <ErrorState error={error} onRetry={load} />

      <Card className="overflow-hidden">
        {!meetings ? (
          <TableSkeleton rows={5} />
        ) : meetings.length ? (
          <DataTable columns={columns} rows={meetings} />
        ) : (
          <EmptyState
            title={query || projectId || status ? 'No meetings match those filters' : 'No meetings yet'}
            description={
              query || projectId || status
                ? 'Try clearing your search or changing project/status filters.'
                : 'Record or upload a meeting, or paste a transcript to get started.'
            }
            action={
              !query && !projectId && !status && canEdit && (
                <Link to="/recorder">
                  <Button size="sm">
                    <Plus size={14} /> Add a meeting
                  </Button>
                </Link>
              )
            }
          />
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete meeting?"
        description={`Delete "${deleteTarget?.title}" along with its recording, transcript, summary, action items, and search vectors? This cannot be undone.`}
        confirmLabel="Delete meeting"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
