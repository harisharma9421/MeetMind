import { FlaskConical } from 'lucide-react';
import { Card, PageHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';

export function EvaluationsPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="AI QUALITY & BENCHMARKS"
        title="AI evaluation dashboard"
        description="Measured WER, CER, DER, ROUGE, BERTScore, Action Item F1, and RAG retrieval metrics."
      />

      <Card className="p-6">
        <EmptyState
          icon={FlaskConical}
          title="No evaluation benchmark runs recorded yet"
          description="Per project policy, MeetMind displays only real measured benchmark results stored in PostgreSQL evaluation_runs. Dataset ingestion (Phase 2) and automated evaluation pipelines (Phase 9) will populate this view."
        />
      </Card>
    </div>
  );
}
