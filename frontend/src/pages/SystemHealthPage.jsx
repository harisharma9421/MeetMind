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
  const asyncRunner = status?.asyncRunner || {};

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="INFRASTRUCTURE TELEMETRY"
        title="System health"
        description="Live readiness across Express, PostgreSQL Async Runner, FastAPI, PyAV/SciPy media decoder, Whisper, Diarization, and Groq."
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
              detail={
                whisper.available
                  ? `${whisper.engine === 'transformers' ? 'Transformers' : 'Faster-Whisper'} · ${whisper.defaultModel || status?.whisperModel} (${whisper.modelState || 'ready'}) · ${(whisper.device || 'cpu').toUpperCase()} ${(whisper.computeType || 'int8').toUpperCase()}`
                  : 'Whisper engine unavailable'
              }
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
              name="Local Async Runner"
              detail={
                asyncRunner.status === 'ok'
                  ? `PostgreSQL-backed · ${asyncRunner.counts?.active ?? 0} active / ${asyncRunner.counts?.waiting ?? 0} queued`
                  : (asyncRunner.error || 'Unavailable')
              }
              ok={asyncRunner.status === 'ok'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Cpu size={15} className="text-indigo-600" /> Hardware &amp; ASR Runtime
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Audio and video files decode natively in-memory via PyAV (bundled libav) and SciPy into 16 kHz mono float32 arrays.
                System FFmpeg executables are {decoder.systemFfmpegRequired ? 'required' : 'not required'}.
              </p>
              {whisper.hardware && (
                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <span className="text-slate-500 block">CPU / Threads</span>
                    <strong className="font-mono-metric text-slate-900">
                      {whisper.hardware.physicalCores}C / {whisper.hardware.logicalThreads}T (ASR={whisper.cpuThreads ?? 4})
                    </strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <span className="text-slate-500 block">RAM Available</span>
                    <strong className="font-mono-metric text-slate-900">
                      {whisper.hardware.ramAvailableGb ?? '—'} / {whisper.hardware.ramTotalGb ?? '—'} GB
                    </strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <span className="text-slate-500 block">CPU Compute Types</span>
                    <strong className="font-mono-metric text-slate-900">
                      {(whisper.hardware.cpuSupportedComputeTypes || ['int8', 'float32']).join(', ')}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <span className="text-slate-500 block">CUDA / GPU</span>
                    <strong className="font-mono-metric text-slate-900">
                      {whisper.hardware.torchCudaAvailable
                        ? whisper.hardware.gpuName || 'CUDA Active'
                        : `CPU Mode (CT2 CUDA GPUs: ${whisper.hardware.cudaDeviceCount ?? 0})`}
                    </strong>
                  </div>
                </div>
              )}
              {whisper.recentPerformance && (
                <div className="rounded-lg bg-indigo-50/70 border border-indigo-100 px-3 py-2 text-[11px] flex flex-wrap justify-between gap-2">
                  <span className="text-indigo-900 font-semibold">
                    Latest run: {whisper.recentPerformance.model} ({whisper.recentPerformance.computeType})
                  </span>
                  <span className="font-mono-metric text-indigo-700">
                    {whisper.recentPerformance.audioDurationSeconds}s audio in {whisper.recentPerformance.inferenceSeconds}s · RTF {whisper.recentPerformance.realTimeFactor}x
                  </span>
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Server size={15} className="text-indigo-600" /> Background job telemetry
              </div>
              {asyncRunner.counts ? (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  {[
                    ['Active', asyncRunner.counts.active ?? 0],
                    ['Queued', asyncRunner.counts.waiting ?? 0],
                    ['Paused', asyncRunner.counts.paused ?? 0],
                    ['Completed', asyncRunner.counts.completed ?? 0],
                    ['Failed', asyncRunner.counts.failed ?? 0],
                  ].map(([label, val]) => (
                    <div key={label} className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 flex justify-between">
                      <span className="text-slate-600">{label}</span>
                      <span className="font-mono-metric font-semibold text-slate-900">{val}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Activity size={14} className="text-slate-400" />
                  <span>PostgreSQL job telemetry initializing.</span>
                </div>
              )}

              {status?.groqMetrics && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <strong className="text-slate-900">Groq API &amp; Rate-Limit Monitor</strong>
                    <span className="text-[11px] text-slate-500">
                      Map: {status.groqMetrics.activeMapModel} · Reduce: {status.groqMetrics.activeReduceModel}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    {[
                      ['Safe TPM Budget', `${status.groqMetrics.internalTpmBudget} / ${status.groqMetrics.configuredTpmLimit}`],
                      ['Est. Used (60s)', status.groqMetrics.estimatedConsumedTokensLast60s ?? 0],
                      ['Est. Available', status.groqMetrics.estimatedAvailableTokens ?? 0],
                      ['Reserved / Active', `${status.groqMetrics.reservedTokens ?? 0} (${status.groqMetrics.activeRequests ?? 0})`],
                      ['429 / Retries', `${status.groqMetrics.rateLimit429Count ?? 0} / ${status.groqMetrics.retryCount ?? 0}`],
                      ['Success / Cache Hits', `${status.groqMetrics.successfulRequestCount ?? 0} / ${status.groqMetrics.cacheHitCount ?? 0}`],
                      ['Avg Latency', `${status.groqMetrics.avgLatencyMs ?? 0} ms`],
                      ['Cooldown', `${status.groqMetrics.cooldownRemainingSeconds ?? 0} s`],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                        <span className="text-slate-500 block">{k}</span>
                        <strong className="font-mono-metric text-slate-900">{v}</strong>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Token figures reflect local sliding-window estimates reconciled with API usage
                    {status.groqMetrics.providerHeaderRemainingTokens !== null && status.groqMetrics.providerHeaderRemainingTokens !== undefined
                      ? ` · Provider header remaining TPM: ${status.groqMetrics.providerHeaderRemainingTokens}`
                      : '.'}
                  </p>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
