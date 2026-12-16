import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, RefreshCw, RotateCcw, Square } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateTimeLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const STATUS_BADGES = {
  queued: 'bg-amber-50 text-amber-700 border-amber-200',
  processing: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  paused: 'bg-amber-50 text-amber-800 border-amber-300',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function JobsPage() {
  const { canEdit } = useWorkspace();
  const toast = useToast();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/jobs');
      setJobs(data.jobs || []);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function cancelJob(id) {
    setBusyId(id);
    try {
      await api.post(`/jobs/${id}/cancel`);
      toast?.info('Cancellation requested.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusyId(null);
    }
  }

  async function retryJob(id) {
    setBusyId(id);
    try {
      await api.post(`/jobs/${id}/retry`);
      toast?.success('Job re-queued.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ASYNC ORCHESTRATION"
        title="Background jobs"
        description="Persistent transcription, diarization, summarization, and indexing job history backed by PostgreSQL."
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      <Card>
        {loading && jobs.length === 0 ? (
          <TableSkeleton rows={6} />
        ) : jobs.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={Activity}
              title="No background jobs recorded yet"
              description="Upload a recording or trigger AI summarization on a meeting to inspect queue execution here."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50/70">
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Meeting</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Stage &amp; Progress</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4 font-mono-metric font-semibold text-slate-900">{job.jobType}</td>
                    <td className="py-3 px-4">
                      {job.meetingId ? (
                        <Link to={`/meeting/${job.meetingId}`} className="text-indigo-600 font-medium hover:underline">
                          {job.meetingTitle || job.meetingId.slice(0, 8)}
                        </Link>
                      ) : (
                        <span className="text-slate-400">Workspace</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border ${STATUS_BADGES[job.status] || STATUS_BADGES.queued}`}>
                        {job.status}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-slate-700">{job.stageLabel || '-'}</span>
                        {typeof job.progressPct === 'number' && (
                          <span className="font-mono-metric text-[11px] text-slate-500">({job.progressPct}%)</span>
                        )}
                        {job.telemetry?.totalChunks ? (
                          <span className="font-mono-metric text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {job.telemetry.completedChunks ?? 0}/{job.telemetry.totalChunks} chunks
                            {job.telemetry.cachedChunks ? ` · ${job.telemetry.cachedChunks} cached` : ''}
                          </span>
                        ) : null}
                      </div>
                      {job.errorMessage && (
                        <p className="text-[11px] text-rose-600 mt-0.5 max-w-md truncate" title={job.errorMessage}>
                          {job.errorMessage}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{dateTimeLabel(job.createdAt)}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {canEdit && ['queued', 'processing'].includes(job.status) && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === job.id}
                          onClick={() => cancelJob(job.id)}
                        >
                          <Square size={12} /> Cancel
                        </Button>
                      )}
                      {canEdit && ['failed', 'cancelled', 'paused'].includes(job.status) && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === job.id}
                          onClick={() => retryJob(job.id)}
                        >
                          <RotateCcw size={12} /> {job.status === 'paused' ? 'Resume' : 'Retry'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
