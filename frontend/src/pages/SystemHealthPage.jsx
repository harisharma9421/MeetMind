import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, RefreshCw, Server } from 'lucide-react';
import { api, messageOf } from '../api';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { CardSkeleton } from '../components/ui/Skeleton';

function HealthCard({ name, detail, ok, warnLabel = 'Unavailable' }) {
  return (
    <Card className="p-5 flex items-start justify-between gap-3">
      <div>
        <div className="text-xs font-bold text-slate-900">{name}</div>
        <div className="text-xs text-slate-500 mt-1">{detail}</div>
      </div>
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${
          ok
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : 'bg-amber-50 text-amber-700 border-amber-200'
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
        {ok ? 'Operational' : warnLabel}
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

  const decoder = status?.mediaDecoder || {};
  const whisper = status?.whisper || {};
  const diarization = status?.diarization || {};
  const redis = status?.redis || {};
  const bullmq = status?.bullmq || {};

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="INFRASTRUCTURE TELEMETRY"
        title="System health"
        description="Live readiness across Express, PostgreSQL, Redis/BullMQ, FastAPI, PyAV/SciPy media decoder, Whisper, Diarization, and Groq."
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {loading && !status ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 9 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <HealthCard name="Express API" detail="REST backend & SSE gateway (:5000)" ok={status?.backend === 'ok'} />
            <HealthCard name="PostgreSQL" detail={health?.database === 'ok' ? 'Connected & accepting queries' : (health?.error || 'Unavailable')} ok={health?.database === 'ok'} />
            <HealthCard name="FastAPI AI Service" detail={status?.aiService === 'ok' ? 'Connected (:8000)' : (status?.aiMessage || 'Unavailable')} ok={status?.aiService === 'ok'} />
            <HealthCard
              name="Media Decoder (PyAV + SciPy)"
              detail={
                decoder.ready
                  ? `PyAV ${decoder.pyavVersion || 'ok'} · NumPy ${decoder.numpyVersion || 'ok'} · ${(decoder.supportedFormats || []).join(', ')}`
                  : 'PyAV / NumPy / SciPy not ready'
              }
              ok={Boolean(decoder.ready)}
            />
            <HealthCard
              name="Whisper ASR"
              detail={`${whisper.defaultModel || status?.whisperModel || 'Unavailable'} · Device: ${whisper.device || 'cpu'}`}
              ok={Boolean(whisper.available)}
            />
            <HealthCard
              name="Speaker Diarization"
              detail={
                diarization.pyannoteInstalled && diarization.hfTokenConfigured
                  ? `Pyannote ready (${diarization.pyannoteModel})`
                  : diarization.acousticFallbackAvailable
                    ? 'Acoustic MFCC fallback active (no HF_TOKEN for Pyannote)'
                    : 'Unavailable'
              }
              ok={Boolean(diarization.ready)}
            />
            <HealthCard name="Groq LLM" detail={status?.groqConfigured ? `Model: ${status.groqModel}` : 'GROQ_API_KEY missing'} ok={Boolean(status?.groqConfigured)} />
            <HealthCard name="Hugging Face Embeddings" detail={status?.embeddingModel || 'Not configured'} ok={Boolean(status?.embeddingModel)} />
            <HealthCard
              name="Redis & BullMQ"
              detail={
                bullmq.mode === 'inline'
                  ? 'Running in inline queue fallback mode'
                  : redis.connected
                    ? `Connected · ${Object.keys(status?.queues || {}).length} durable queues`
                    : (redis.error || 'Redis not connected')
              }
              ok={Boolean(redis.connected || bullmq.mode === 'inline')}
              warnLabel={bullmq.mode === 'inline' ? 'Inline' : 'Unavailable'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Cpu size={15} className="text-indigo-600" /> Media decoding architecture
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Audio and video files decode natively in-memory via PyAV (bundled libav) and SciPy into 16 kHz mono float32 arrays.
                System FFmpeg/FFprobe executables on PATH are {decoder.systemFfmpegRequired ? 'required' : 'not required'}.
              </p>
            </Card>

            <Card className="p-5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Server size={15} className="text-indigo-600" /> Background queue telemetry
              </div>
              {status?.queues && Object.keys(status.queues).length > 0 ? (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {Object.entries(status.queues).map(([qName, counts]) => (
                    <div key={qName} className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 flex justify-between">
                      <span className="font-mono-metric text-slate-700">{qName}</span>
                      <span className="text-slate-500">
                        {counts.active ?? 0} active / {counts.waiting ?? 0} queued
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Activity size={14} className="text-slate-400" />
                  <span>{redis.connected ? 'Queues idle.' : 'Start Redis (docker compose up -d redis) to enable durable BullMQ queues.'}</span>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
