import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowDownToLine, BarChart3, CheckCheck, Clock, Users } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { CardSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

import { isOverdueTask } from '../utils/tasks';

export function AnalyticsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const toast = useToast();
  const [dashboard, setDashboard] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    Promise.all([api.get('/dashboard'), api.get('/meetings'), api.get('/action-items')])
      .then(([dRes, mRes, aRes]) => {
        setDashboard(dRes.data);
        setMeetings(mRes.data.meetings || []);
        setItems(aRes.data.actionItems || []);
      })
      .catch((err) => setError(messageOf(err)));
  }, [activeWorkspaceId]);

  const completionPct =
    dashboard?.totalActionItems > 0
      ? Math.round((dashboard.completedTasks / dashboard.totalActionItems) * 100)
      : 0;

  const overdueCount = items.filter((t) => isOverdueTask(t)).length;

  const statusBreakdown = [
    { name: 'Backlog', count: dashboard?.backlogTasks ?? dashboard?.pendingTasks ?? 0 },
    { name: 'Doing', count: dashboard?.doingTasks ?? 0 },
    { name: 'Review', count: dashboard?.reviewTasks ?? 0 },
    { name: 'Done', count: dashboard?.doneTasks ?? dashboard?.completedTasks ?? 0 },
  ];

  async function exportCsv() {
    try {
      const { data: blob } = await api.get('/action-items/export', { responseType: 'blob' });
      downloadBlob(blob, 'meetmind-action-items.csv');
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="WORKSPACE METRICS"
        title="Meeting analytics"
        description="Real-time metrics computed directly from PostgreSQL workspace records."
        action={
          <>
            <Link to="/reports">
              <Button variant="secondary" size="sm">Meeting PDF reports</Button>
            </Link>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!items.length}>
              <ArrowDownToLine size={14} /> Export tasks CSV
            </Button>
          </>
        }
      />

      <ErrorState error={error} />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {!dashboard ? (
          Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <Card className="p-5">
              <div className="flex justify-between text-xs font-semibold text-slate-500">
                <span>TOTAL MEETINGS</span>
                <Users size={16} className="text-indigo-600" />
              </div>
              <div className="font-mono-metric text-3xl font-bold mt-2">{dashboard.totalMeetings}</div>
              <p className="text-xs text-slate-500 mt-1">{meetings.filter((m) => m.hasSummary).length} with AI summaries</p>
            </Card>
            <Card className="p-5">
              <div className="flex justify-between text-xs font-semibold text-slate-500">
                <span>TASK COMPLETION</span>
                <CheckCheck size={16} className="text-emerald-600" />
              </div>
              <div className="font-mono-metric text-3xl font-bold mt-2">{completionPct}%</div>
              <p className="text-xs text-slate-500 mt-1">{dashboard.completedTasks} of {dashboard.totalActionItems} tasks done</p>
            </Card>
            <Card className="p-5">
              <div className="flex justify-between text-xs font-semibold text-slate-500">
                <span>OVERDUE TASKS</span>
                <Clock size={16} className="text-rose-600" />
              </div>
              <div className="font-mono-metric text-3xl font-bold mt-2">{overdueCount}</div>
              <p className="text-xs text-slate-500 mt-1">Open items past target date</p>
            </Card>
            <Card className="p-5">
              <div className="flex justify-between text-xs font-semibold text-slate-500">
                <span>READY MEETINGS</span>
                <Activity size={16} className="text-sky-600" />
              </div>
              <div className="font-mono-metric text-3xl font-bold mt-2">
                {meetings.filter((m) => m.processingStatus === 'completed').length}
              </div>
              <p className="text-xs text-slate-500 mt-1">Fully processed</p>
            </Card>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <CardHeader title="Monthly meeting frequency" subtitle="Last 6 months" />
          <div className="p-5 h-64">
            {dashboard?.activity?.some((x) => x.count > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dashboard.activity} margin={{ top: 8, right: 10, bottom: 0, left: -24 }}>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="count" stroke="#4f46e5" fill="#e0e7ff" strokeWidth={2.5} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={BarChart3} title="No meeting activity yet" description="Create meetings to populate trends." className="py-8" />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Action item status breakdown" subtitle="Current workspace distribution" />
          <div className="p-5 h-64">
            {dashboard?.totalActionItems > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={statusBreakdown} margin={{ top: 8, right: 10, bottom: 0, left: -24 }}>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#4f46e5" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={CheckCheck} title="No action items yet" description="Action item distributions appear once tasks exist." className="py-8" />
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
