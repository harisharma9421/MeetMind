import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { api, messageOf } from '../api';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { CardSkeleton } from '../components/ui/Skeleton';

function HealthCard({ name, detail, ok }) {
  return (
    <Card className="p-5 flex items-start justify-between gap-3">
      <div>
        <div className="text-xs font-bold text-slate-900">{name}</div>
        <div className="text-xs text-slate-500 mt-1">{detail}</div>
      </div>
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
          ok
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : 'bg-amber-50 text-amber-700 border-amber-200'
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
        {ok ? 'Operational' : 'Unavailable'}
      </span>
    </Card>
  );
}

export function SystemHealthPage() {
  const [health, setHealth] = useState(null);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    Promise.all([
      api.get('/health').catch((err) => ({ data: { status: 'degraded', database: 'unavailable', error: messageOf(err) } })),
      api.get('/system/status'),
    ])
      .then(([hRes, sRes]) => {
        setHealth(hRes.data);
        setStatus(sRes.data);
      })
      .catch((err) => setError(messageOf(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="INFRASTRUCTURE TELEMETRY"
        title="System health"
        description="Live connectivity and configuration status across Express, PostgreSQL, FastAPI, Whisper, Groq, and FFmpeg."
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {loading && !status ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <HealthCard name="Express API" detail="REST backend (:5000)" ok={status?.backend === 'ok'} />
          <HealthCard name="PostgreSQL" detail={health?.database === 'ok' ? 'Connected & accepting queries' : (health?.error || 'Unavailable')} ok={health?.database === 'ok'} />
          <HealthCard name="FastAPI AI Service" detail={status?.aiService === 'ok' ? 'Connected (:8000)' : (status?.aiMessage || 'Unavailable')} ok={status?.aiService === 'ok'} />
          <HealthCard name="Groq LLM" detail={status?.groqConfigured ? `Model: ${status.groqModel}` : 'GROQ_API_KEY missing'} ok={Boolean(status?.groqConfigured)} />
          <HealthCard name="Hugging Face Embeddings" detail={status?.embeddingModel || 'Not configured'} ok={Boolean(status?.embeddingModel)} />
          <HealthCard name="Whisper ASR & FFmpeg" detail={`${status?.whisperModel || 'Whisper'} · FFmpeg ${status?.ffmpeg ? 'detected' : 'missing'}`} ok={Boolean(status?.whisperModel && status?.ffmpeg)} />
        </div>
      )}

      <Card className="p-5 flex items-center gap-3 text-xs text-slate-600">
        <Activity size={16} className="text-indigo-600 shrink-0" />
        <span>Redis + BullMQ background worker queue telemetry will appear here once Phase 4 is deployed.</span>
      </Card>
    </div>
  );
}
