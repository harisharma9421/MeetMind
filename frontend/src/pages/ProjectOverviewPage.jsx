import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Cpu,
  Database,
  FlaskConical,
  RefreshCw,
} from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateTimeLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { CardSkeleton } from '../components/ui/Skeleton';

function StatusPill({ label, ok, neutral = false }) {
  const cls = neutral
    ? 'bg-slate-100 text-slate-700 border-slate-200'
    : ok
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : 'bg-amber-50 text-amber-700 border-amber-200';
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${cls}`}>
      {!neutral && <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />}
      {label}
    </span>
  );
}

export function ProjectOverviewPage() {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [mRes, evalRes, dsRes, jobRes, sysRes] = await Promise.allSettled([
        api.get('/meetings'),
        api.get('/evaluations/runs', { params: { limit: 10 } }),
        api.get('/datasets'),
        api.get('/jobs', { params: { limit: 50 } }),
        api.get('/system/status'),
      ]);

      setSnapshot({
        meetings: mRes.status === 'fulfilled' ? mRes.value.data.meetings || [] : null,
        runs: evalRes.status === 'fulfilled' ? evalRes.value.data.runs || [] : null,
        datasets: dsRes.status === 'fulfilled' ? dsRes.value.data.datasets || [] : null,
        jobs: jobRes.status === 'fulfilled' ? jobRes.value.data.jobs || [] : null,
        sys: sysRes.status === 'fulfilled' ? sysRes.value.data : null,
      });
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  const meetings = snapshot?.meetings || [];
  const indexedCount = meetings.filter((m) => m.processingStatus === 'transcribed' || m.processingStatus === 'completed').length;
  const runs = snapshot?.runs || [];
  const latestRun = runs[0] || null;
  const datasets = snapshot?.datasets || [];
  const downloadedDatasets = datasets.filter((d) => d.downloaded || d.localExists).length;
  const jobs = snapshot?.jobs || [];
  const runningJobs = jobs.filter((j) => ['queued', 'active', 'processing'].includes(j.status)).length;
  const completedJobs = jobs.filter((j) => j.status === 'completed').length;
  const failedJobs = jobs.filter((j) => j.status === 'failed').length;
  const sys = snapshot?.sys || null;

  const cards = [
    {
      title: 'Knowledge Base',
      to: '/knowledge-base',
      icon: BookOpen,
      stat: snapshot?.meetings ? `${indexedCount} indexed meetings` : 'Unavailable',
      pill: snapshot?.meetings
        ? { label: indexedCount > 0 ? 'Synced' : 'Empty', ok: indexedCount > 0, neutral: indexedCount === 0 }
        : { label: 'Unavailable', ok: false },
      detail: snapshot?.meetings
        ? `${meetings.length} total workspace meetings · semantic ChromaDB + PostgreSQL FTS`
        : 'Could not load knowledge base status.',
      cta: 'Open Knowledge Base',
    },
    {
      title: 'AI Evals',
      to: '/evaluations',
      icon: FlaskConical,
      stat: snapshot?.runs ? `${runs.length} recorded run${runs.length === 1 ? '' : 's'}` : 'Unavailable',
      pill: latestRun
        ? { label: latestRun.status === 'completed' ? 'Verified' : latestRun.status, ok: latestRun.status === 'completed' }
        : { label: 'No runs yet', ok: false, neutral: true },
      detail: latestRun
        ? `Latest: ${latestRun.suite_name} on ${latestRun.dataset_name} (${dateTimeLabel(latestRun.completed_at || latestRun.created_at)})`
        : 'Run ASR, diarization, summarization, extraction, or RAG evaluations.',
      cta: 'Open AI Evals',
    },
    {
      title: 'Datasets',
      to: '/datasets',
      icon: Database,
      stat: snapshot?.datasets ? `${datasets.length} cataloged · ${downloadedDatasets} local` : 'Unavailable',
      pill: {
        label: downloadedDatasets > 0 ? 'Ready' : 'Catalog only',
        ok: downloadedDatasets > 0,
        neutral: downloadedDatasets === 0,
      },
      detail: 'Version-pinned Hugging Face subsets and verified evaluation sets without FFmpeg dependencies.',
      cta: 'Open Datasets',
    },
    {
      title: 'Background Jobs',
      to: '/jobs',
      icon: Cpu,
      stat: snapshot?.jobs ? `${runningJobs} running · ${completedJobs} completed` : 'Unavailable',
      pill: failedJobs > 0
        ? { label: `${failedJobs} failed`, ok: false }
        : runningJobs > 0
          ? { label: 'Processing', ok: true }
          : { label: 'Idle', ok: true, neutral: true },
      detail: snapshot?.jobs
        ? `PostgreSQL local async runner · ${completedJobs} completed, ${failedJobs} failed across recent jobs`
        : 'Job history unavailable.',
      cta: 'Open Background Jobs',
    },
    {
      title: 'System Health',
      to: '/system-health',
      icon: Activity,
      stat: sys ? (sys.aiService === 'ok' ? 'All services online' : 'AI service offline') : 'Unavailable',
      pill: sys
        ? { label: sys.aiService === 'ok' ? 'Operational' : 'Degraded', ok: sys.aiService === 'ok' && sys.backend === 'ok' }
        : { label: 'Unavailable', ok: false },
      detail: sys
        ? `ASR: ${sys.whisper?.engine || 'faster_whisper'} (${sys.whisper?.defaultModel || sys.whisperModel || 'base'}, ${sys.whisper?.modelState || 'ready'}) · PyAV ${sys.mediaDecoder?.ready ? 'ready' : 'unavailable'}`
        : 'Start Express and FastAPI services to view live health telemetry.',
      cta: 'Open System Health',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="PROJECT INFRASTRUCTURE & AI OPS"
        title="Project overview"
        description={`${activeWorkspace?.name || 'Workspace'} · Quick access to Knowledge Base, AI Evals, Datasets, Background Jobs, and System Health.`}
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {loading && !snapshot ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 5 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map(({ title, to, icon: Icon, stat, pill, detail, cta }) => (
            <Card key={to} className="p-5 flex flex-col justify-between gap-4 hover:border-indigo-300 transition-colors">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                      <Icon size={17} />
                    </span>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">{title}</h2>
                      <p className="font-mono-metric text-xs font-semibold text-indigo-700">{stat}</p>
                    </div>
                  </div>
                  <StatusPill {...pill} />
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">{detail}</p>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <Link
                  to={to}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  {cta} <ArrowRight size={13} />
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
