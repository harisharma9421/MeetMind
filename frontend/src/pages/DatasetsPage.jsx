import { useCallback, useEffect, useState } from 'react';
import { Database, ExternalLink, RefreshCw } from 'lucide-react';
import { api, messageOf } from '../api';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { TableSkeleton } from '../components/ui/Skeleton';

export function DatasetsPage() {
  const [datasets, setDatasets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/datasets');
      setDatasets(data.datasets || []);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="BENCHMARK CORPORA"
        title="Dataset catalog & subsets"
        description="Verified public speech, diarization, meeting summarization, and retrieval corpora managed by datasets/scripts/."
        action={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />

      <ErrorState error={error} onRetry={load} />

      <Card>
        {loading && datasets.length === 0 ? (
          <TableSkeleton rows={6} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50/70">
                  <th className="py-3 px-4">Key</th>
                  <th className="py-3 px-4">Source Repo</th>
                  <th className="py-3 px-4">Task &amp; Lang</th>
                  <th className="py-3 px-4">License</th>
                  <th className="py-3 px-4">Local Subset</th>
                  <th className="py-3 px-4">SHA-256 / Stats</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((ds) => (
                  <tr key={ds.key} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4 font-mono-metric font-bold text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <Database size={13} className="text-indigo-600" />
                        {ds.key}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {ds.sourceUrl?.startsWith('http') ? (
                        <a
                          href={ds.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-indigo-600 hover:underline inline-flex items-center gap-1 font-medium"
                        >
                          {ds.repoId} <ExternalLink size={11} />
                        </a>
                      ) : (
                        <span className="text-slate-700 font-medium">{ds.repoId}</span>
                      )}
                      <div className="text-[11px] text-slate-400">
                        {ds.config || 'default'} · {ds.split}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-medium text-slate-800 block">{ds.task}</span>
                      <span className="font-mono-metric text-[11px] text-slate-500 uppercase">{ds.language}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono-metric text-[11px]">
                        {ds.license}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {ds.downloaded ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                          {ds.sampleCount} samples{ds.normalizedAvailable ? ' · normalized' : ''}
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[11px]">
                          Not downloaded
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-metric text-[11px] text-slate-500">
                      {ds.sha256 ? `${ds.sha256.slice(0, 12)}...` : '—'}
                      {ds.stats?.totalAudioSeconds ? ` · ${ds.stats.totalAudioSeconds}s audio` : ''}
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
