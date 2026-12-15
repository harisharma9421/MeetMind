import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FlaskConical, Play, RefreshCw } from 'lucide-react';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateTimeLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

export function EvaluationsPage() {
  const { activeWorkspace } = useWorkspace();
  const toast = useToast();

  const [runs, setRuns] = useState([]);
  const [experiments, setExperiments] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const [suite, setSuite] = useState('summarization');
  const [datasetKey, setDatasetKey] = useState('dialogsum');
  const [maxSamples, setMaxSamples] = useState(10);
  const [modelName, setModelName] = useState('');
  const [useGroq, setUseGroq] = useState(false);

  const canRunEval = ['Owner', 'Admin'].includes(activeWorkspace?.role);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [runsRes, dsRes, expRes] = await Promise.all([
        api.get('/evaluations/runs'),
        api.get('/datasets').catch(() => ({ data: { datasets: [] } })),
        api.get('/evaluations/experiments').catch(() => ({ data: { experiments: [] } })),
      ]);
      setRuns(runsRes.data.runs || []);
      setDatasets(dsRes.data.datasets || []);
      setExperiments(expRes.data.experiments || []);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function executeBenchmark(e) {
    e.preventDefault();
    setRunning(true);
    setError('');
    try {
      await api.post('/evaluations/runs', {
        suite,
        datasetKey,
        maxSamples: Number(maxSamples) || 10,
        useGroq,
        modelName: modelName.trim() || undefined,
      });
      toast?.success(`Evaluation '${suite}' completed on '${datasetKey}'.`);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setRunning(false);
    }
  }

  async function exportRun(runId, format) {
    try {
      const { data } = await api.get(`/evaluations/runs/${runId}/export?format=${format}`, {
        responseType: 'blob',
      });
      downloadBlob(data, `evaluation-${runId.slice(0, 8)}.${format}`);
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  const qualityChartData = useMemo(() => {
    return runs
      .slice(0, 10)
      .reverse()
      .map((run) => {
        const map = {};
        for (const m of run.metrics || []) {
          if (m.unit !== 'ms' && m.unit !== 'MB') {
            map[m.name] = Number(m.value);
          }
        }
        return {
          label: `${run.dataset_name} (${run.model_config?.model?.split('/').pop() || run.evaluation_type})`,
          rouge1: map.rouge1 ?? null,
          rougeL: map.rougeL ?? null,
          wer: map.wer ?? null,
          cer: map.cer ?? null,
          f1: map.f1 ?? null,
          mrr: map.mrr ?? null,
          'recall@3': map['recall@3'] ?? null,
        };
      });
  }, [runs]);

  const downloadedDatasets = useMemo(
    () => datasets.filter((d) => d.downloaded),
    [datasets],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="AI QUALITY & BENCHMARKS"
        title="AI evaluation dashboard"
        description="Measured WER, CER, DER, ROUGE-1/2/L, Action Item Precision/Recall/F1, and RAG Recall@K/MRR persisted from actual runs."
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      {canRunEval && (
        <Card>
          <CardHeader
            title="Run reproducible benchmark"
            subtitle="Restricted to workspace Owners and Admins · evaluates downloaded subsets without fabricating metrics"
          />
          <form onSubmit={executeBenchmark} className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
            <FormField label="Evaluation suite">
              <select
                value={suite}
                onChange={(e) => {
                  const next = e.target.value;
                  setSuite(next);
                  if (next === 'transcription') setDatasetKey('librispeech_clean');
                  else if (next === 'action_extraction') setDatasetKey('action_items_gold');
                  else if (next === 'rag') setDatasetKey('dialogsum');
                  else if (next === 'summarization') setDatasetKey('dialogsum');
                }}
                className={inputClassName}
              >
                <option value="summarization">Summarization (ROUGE)</option>
                <option value="action_extraction">Action Extraction (P/R/F1)</option>
                <option value="rag">RAG Retrieval (Recall@K / MRR)</option>
                <option value="transcription">Whisper ASR (WER / CER)</option>
                <option value="diarization">Diarization (DER / JER)</option>
              </select>
            </FormField>

            <FormField label="Dataset subset">
              <select value={datasetKey} onChange={(e) => setDatasetKey(e.target.value)} className={inputClassName}>
                {downloadedDatasets.length ? (
                  downloadedDatasets.map((d) => (
                    <option key={d.key} value={d.key}>
                      {d.key} ({d.sampleCount} samples)
                    </option>
                  ))
                ) : (
                  <option value={datasetKey}>{datasetKey}</option>
                )}
              </select>
            </FormField>

            <FormField label="Sample limit">
              <input
                type="number"
                min={1}
                max={50}
                value={maxSamples}
                onChange={(e) => setMaxSamples(e.target.value)}
                className={inputClassName}
              />
            </FormField>

            <FormField label="Model / mode" optional>
              {suite === 'transcription' ? (
                <select value={modelName || 'openai/whisper-base'} onChange={(e) => setModelName(e.target.value)} className={inputClassName}>
                  <option value="openai/whisper-tiny">openai/whisper-tiny</option>
                  <option value="openai/whisper-base">openai/whisper-base</option>
                  <option value="openai/whisper-small">openai/whisper-small</option>
                </select>
              ) : (
                <label className="flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={useGroq} onChange={(e) => setUseGroq(e.target.checked)} className="h-4 w-4 text-indigo-600 rounded" />
                  <span>Use Groq LLM</span>
                </label>
              )}
            </FormField>

            <Button type="submit" loading={running}>
              <Play size={14} /> Start benchmark
            </Button>
          </form>
        </Card>
      )}

      {loading && runs.length === 0 ? (
        <Card className="p-6">
          <TableSkeleton rows={5} />
        </Card>
      ) : runs.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={FlaskConical}
            title="No evaluation benchmark runs recorded yet"
            description="No synthetic metrics are displayed. Execute an evaluation run above or run evaluation/scripts/run_benchmarks.py --save-db to persist verified benchmarks."
          />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader
              title="Measured score comparison"
              subtitle="Normalized 0–1 scores across recorded runs (higher is better except WER/CER)"
            />
            <div className="p-5 h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={qualityChartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="rouge1" name="ROUGE-1" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="rougeL" name="ROUGE-L" fill="#818cf8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="f1" name="Extraction F1" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="mrr" name="RAG MRR" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="wer" name="WER (lower better)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="cer" name="CER (lower better)" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Evaluation run history"
              subtitle={`${runs.length} recorded benchmark runs`}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50/70">
                    <th className="py-3 px-4">Suite / Type</th>
                    <th className="py-3 px-4">Dataset</th>
                    <th className="py-3 px-4">Model</th>
                    <th className="py-3 px-4">Samples</th>
                    <th className="py-3 px-4">Measured Metrics</th>
                    <th className="py-3 px-4">Recorded</th>
                    <th className="py-3 px-4 text-right">Export</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.map((run) => (
                    <tr key={run.id} className="hover:bg-slate-50/60 align-top">
                      <td className="py-3 px-4">
                        <strong className="text-slate-900 block">{run.suite_name}</strong>
                        <span className="font-mono-metric text-[11px] text-slate-500">{run.evaluation_type}</span>
                      </td>
                      <td className="py-3 px-4 font-mono-metric text-slate-700">{run.dataset_name}</td>
                      <td className="py-3 px-4 font-mono-metric text-[11px] text-slate-700">
                        {run.model_config?.model || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono-metric text-slate-700">{run.sample_count}</td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1.5">
                          {(run.metrics || []).map((m) => (
                            <span
                              key={m.id || m.name}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono-metric text-[11px]"
                            >
                              <span className="text-slate-500">{m.name}:</span>
                              <strong>{Number(m.value).toFixed(m.unit === 'ms' ? 1 : 4)}</strong>
                              {m.unit && m.unit !== 'score' && m.unit !== 'ratio' ? <span className="text-slate-400">{m.unit}</span> : null}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {dateTimeLabel(run.completed_at || run.created_at)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                        <Button variant="secondary" size="sm" onClick={() => exportRun(run.id, 'json')}>
                          <Download size={12} /> JSON
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => exportRun(run.id, 'csv')}>
                          <Download size={12} /> CSV
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {experiments.length > 0 && (
        <Card>
          <CardHeader
            title="Training history, loss curves & checkpoints"
            subtitle={`${experiments.length} reproducible training experiments recorded in training/experiments/`}
          />
          <div className="p-5 space-y-6">
            {experiments.map((exp) => {
              const lossData = (exp.trainLossHistory || []).map((tl, idx) => ({
                epoch: `Ep ${idx + 1}`,
                trainLoss: Number(tl),
                valLoss: exp.valLossHistory?.[idx] !== undefined ? Number(exp.valLossHistory[idx]) : null,
              }));
              const integrated = Boolean(exp.acceptedForIntegration || exp.acceptedForPrimaryExtraction);

              return (
                <div key={exp.experimentId} className="rounded-xl border border-slate-200 p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <strong className="text-sm font-bold text-slate-900 block">{exp.experimentId}</strong>
                      <span className="font-mono-metric text-[11px] text-slate-500">
                        Base: {exp.baseModel} · Dataset: {exp.dataset} ({exp.trainSamples} train / {exp.valSamples} val / {exp.testSamples} test)
                      </span>
                    </div>
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        integrated
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {integrated ? 'Accepted & Integrated' : 'Evaluated · Retained Stronger Baseline'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                    <div className="lg:col-span-6 h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={lossData} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="epoch" tick={{ fontSize: 11, fill: '#64748b' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Line type="monotone" dataKey="trainLoss" name="Train Loss" stroke="#4f46e5" strokeWidth={2} />
                          <Line type="monotone" dataKey="valLoss" name="Val Loss" stroke="#10b981" strokeWidth={2} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="lg:col-span-6 space-y-2 text-xs">
                      <div className="rounded-lg bg-slate-50 p-3 space-y-1 font-mono-metric text-[11px]">
                        <div>
                          <span className="text-slate-500">Checkpoint:</span>{' '}
                          <span className="text-slate-800">{exp.checkpointPath}</span>{' '}
                          <span className={exp.checkpointExists ? 'text-emerald-600' : 'text-amber-600'}>
                            ({exp.checkpointExists ? 'saved' : 'not on disk'})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Config:</span> lr={exp.hyperparameters?.learningRate} · batch={exp.hyperparameters?.batchSize} · epochs={exp.hyperparameters?.epochs} · time={exp.trainingDurationSeconds}s
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded-lg border border-slate-100 p-2.5">
                          <span className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Pretrained Baseline</span>
                          <pre className="text-[11px] font-mono-metric text-slate-700 whitespace-pre-wrap">
                            {JSON.stringify(exp.baselineMetrics, null, 2)}
                          </pre>
                        </div>
                        <div className="rounded-lg border border-slate-100 p-2.5">
                          <span className="text-[11px] font-bold uppercase text-indigo-600 block mb-1">Fine-Tuned Model</span>
                          <pre className="text-[11px] font-mono-metric text-slate-700 whitespace-pre-wrap">
                            {JSON.stringify(exp.tunedMetrics, null, 2)}
                          </pre>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
