import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, RefreshCw } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

export function KnowledgeBasePage() {
  const { activeWorkspaceId, canEdit } = useWorkspace();
  const toast = useToast();
  const [meetings, setMeetings] = useState(null);
  const [status, setStatus] = useState(null);
  const [reindexingId, setReindexingId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    Promise.all([api.get('/meetings'), api.get('/system/status')])
      .then(([mRes, sRes]) => {
        setMeetings(mRes.data.meetings || []);
        setStatus(sRes.data);
      })
      .catch((err) => setError(messageOf(err)));
  }, [activeWorkspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  async function rebuildOne(meetingId) {
    setReindexingId(meetingId);
    try {
      await api.post(`/meetings/${meetingId}/reindex`);
      toast?.success('Meeting transcript reindexed in ChromaDB.');
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setReindexingId('');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="SEMANTIC RETRIEVAL INDEX"
        title="Knowledge base"
        description="Inspect meetings indexed into ChromaDB and manage embedding consistency."
        action={
          <Link to="/assistant">
            <Button size="sm">Open AI Assistant</Button>
          </Link>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {status && (
        <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-600">
            Embedding model:{' '}
            <strong className="font-mono-metric text-slate-900">{status.embeddingModel || 'Not configured'}</strong>
          </div>
          <span className="text-xs text-slate-500">
            PostgreSQL remains authoritative · ChromaDB vectors are rebuildable per meeting
          </span>
        </Card>
      )}

      <Card>
        <CardHeader title="Workspace meetings index" subtitle="Rebuild semantic chunks after editing transcripts" />
        {!meetings ? (
          <TableSkeleton rows={4} />
        ) : meetings.length ? (
          <div className="divide-y divide-slate-100">
            {meetings.map((m) => (
              <div key={m.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <Link to={`/meeting/${m.id}`} className="text-sm font-semibold text-slate-900 hover:text-indigo-600 truncate block">
                    {m.title}
                  </Link>
                  <span className="text-xs text-slate-500">{dateLabel(m.meetingDate)}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusBadge status={m.processingStatus} />
                  {canEdit && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={reindexingId === m.id}
                      onClick={() => rebuildOne(m.id)}
                    >
                      <RefreshCw size={13} /> Reindex
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={BookOpen} title="No meetings in knowledge base" description="Add a meeting with a transcript to build searchable vectors." />
        )}
      </Card>
    </div>
  );
}
