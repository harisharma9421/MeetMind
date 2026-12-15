import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownToLine, ArrowRight, CalendarDays, FileText, Plus, Search } from 'lucide-react';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { useToast } from '../components/ui/Toast';

export function ReportsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const toast = useToast();
  const [meetings, setMeetings] = useState(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .get('/meetings', { params: query ? { search: query } : {} })
        .then(({ data }) => {
          setMeetings(data.meetings || []);
          setError('');
        })
        .catch((err) => setError(messageOf(err)));
    }, 200);
    return () => clearTimeout(timer);
  }, [activeWorkspaceId, query]);

  async function pdf(meeting) {
    setDownloading(meeting.id);
    try {
      const { data } = await api.get(`/meetings/${meeting.id}/report/pdf`, { responseType: 'blob' });
      downloadBlob(data, `${meeting.title.replace(/[^a-z0-9-_]+/gi, '-')}-report.pdf`);
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setDownloading('');
    }
  }

  async function csv() {
    try {
      const { data } = await api.get('/action-items/export', { responseType: 'blob' });
      downloadBlob(data, 'meetmind-action-items.csv');
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="SHARE A CLEAR RECAP"
        title="Reports"
        description="Download formatted PDF meeting recaps or export workspace action items as CSV."
        action={
          <Button variant="secondary" onClick={csv}>
            <ArrowDownToLine size={15} /> Export all tasks
          </Button>
        }
      />

      <ErrorState error={error} />

      <label className="relative block max-w-xs">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a meeting report..."
          className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        />
      </label>

      {meetings && meetings.length === 0 ? (
        <Card>
          <EmptyState
            title={query ? 'No reports found' : 'No reports yet'}
            description="Add and summarize a meeting to generate its PDF report."
            action={
              !query && (
                <Link to="/recorder">
                  <Button size="sm"><Plus size={14} /> Add a meeting</Button>
                </Link>
              )
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(meetings || []).map((meeting) => (
            <Card key={meeting.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <FileText size={17} />
                  </span>
                  <StatusBadge status={meeting.processingStatus} />
                </div>
                <Link to={`/meeting/${meeting.id}`} className="text-sm font-bold text-slate-900 hover:text-indigo-600 block">
                  {meeting.title}
                </Link>
                <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                  <CalendarDays size={13} /> {dateLabel(meeting.meetingDate)}
                </p>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <Link to={`/meeting/${meeting.id}`} className="text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1">
                  View meeting <ArrowRight size={13} />
                </Link>
                <Button variant="secondary" size="sm" loading={downloading === meeting.id} onClick={() => pdf(meeting)}>
                  <ArrowDownToLine size={13} /> PDF
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
