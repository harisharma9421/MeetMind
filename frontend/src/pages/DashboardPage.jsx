import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, CalendarDays, Check, CheckCheck, FileText, ListTodo, Plus, Sparkles, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel, shortDate } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { CardSkeleton, TableSkeleton } from '../components/ui/Skeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { DataTable } from '../components/ui/DataTable';

function KpiCard({ label, value, sub, icon: Icon, tone }) {
  const tones = {
    indigo: 'bg-indigo-50 text-indigo-600',
    sky: 'bg-sky-50 text-sky-600',
    amber: 'bg-amber-50 text-amber-600',
    emerald: 'bg-emerald-50 text-emerald-600',
  };
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${tones[tone] || tones.indigo}`}>
          <Icon size={17} />
        </span>
      </div>
      <div className="font-mono-metric text-2xl sm:text-3xl font-bold text-slate-900">{value ?? 0}</div>
      <p className="text-xs text-slate-500 mt-1.5">{sub}</p>
    </Card>
  );
}

export function DashboardPage() {
  const { activeWorkspaceId, canEdit } = useWorkspace();
  const [data, setData] = useState(null);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api
      .get('/dashboard')
      .then(({ data: d }) => setData(d))
      .catch((err) => setError(messageOf(err)));
  }, [activeWorkspaceId]);

  useEffect(() => {
    load();
    api.get('/system/status').then(({ data: s }) => setStatus(s)).catch(() => {});
  }, [load]);

  const columns = [
    {
      key: 'title',
      header: 'Meeting',
      render: (m) => (
        <Link to={`/meeting/${m.id}`} className="flex items-center gap-3 group">
          <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <FileText size={16} />
          </span>
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
              {m.title}
            </div>
            <div className="text-xs text-slate-500">
              {m.participantCount ?? 0} participants · {m.actionItemCount ?? 0} tasks
            </div>
          </div>
        </Link>
      ),
    },
    {
      key: 'meetingDate',
      header: 'Date',
      render: (m) => <span className="font-mono-metric text-xs text-slate-600">{dateLabel(m.meetingDate)}</span>,
    },
    {
      key: 'processingStatus',
      header: 'Status',
      render: (m) => <StatusBadge status={m.processingStatus} />,
    },
    {
      key: 'open',
      header: '',
      headerClassName: 'text-right',
      cellClassName: 'text-right',
      render: (m) => (
        <Link
          to={`/meeting/${m.id}`}
          aria-label={`Open ${m.title}`}
          className="inline-flex p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
        >
          <ArrowRight size={16} />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="WORKSPACE OVERVIEW"
        title="Good work starts with a clear recap."
        description="Database-backed meeting activity, upcoming deadlines, and recent conversations."
        action={
          canEdit && (
            <Link to="/recorder">
              <Button>
                <Plus size={16} /> New meeting
              </Button>
            </Link>
          )
        }
      />

      <ErrorState error={error} onRetry={load} />

      {status && (!status.groqConfigured || status.aiService !== 'ok') && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
              <Sparkles size={16} />
            </span>
            <div>
              <strong className="text-xs font-bold text-slate-900 block">Finish setting up AI processing</strong>
              <p className="text-xs text-slate-600 mt-0.5">
                {!status.groqConfigured
                  ? 'Add GROQ_API_KEY in ai-service/.env to enable summarization and assistant Q&A.'
                  : 'The FastAPI AI service is currently unavailable. Start it to transcribe and summarize meetings.'}
              </p>
            </div>
          </div>
          <Link to="/system-health" className="text-xs font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1 shrink-0">
            System status <ArrowRight size={13} />
          </Link>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {!data && !error ? (
          Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <KpiCard label="Total meetings" value={data?.totalMeetings ?? 0} sub="Saved in this workspace" icon={Users} tone="indigo" />
            <KpiCard label="Action items" value={data?.totalActionItems ?? 0} sub="Across all meetings" icon={ListTodo} tone="sky" />
            <KpiCard label="In progress" value={data?.inProgressTasks ?? 0} sub={`${data?.pendingTasks ?? 0} still pending`} icon={Activity} tone="amber" />
            <KpiCard label="Completed" value={data?.completedTasks ?? 0} sub="Tasks finished" icon={CheckCheck} tone="emerald" />
          </>
        )}
      </div>

      {/* Chart & Deadlines */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-8 flex flex-col">
          <CardHeader
            title="Meeting activity"
            subtitle="Meetings created over the last six months"
            action={
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" /> Meetings
              </span>
            }
          />
          <div className="p-5 h-60">
            {data?.activity?.some((x) => x.count > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.activity} margin={{ top: 8, right: 10, bottom: 0, left: -24 }}>
                  <defs>
                    <linearGradient id="meetingFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="#4f46e5" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
                  <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }} />
                  <Area type="monotone" dataKey="count" name="Meetings" stroke="#4f46e5" strokeWidth={2.5} fill="url(#meetingFill)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState
                icon={Activity}
                title="Your activity will appear here"
                description="Every meeting saved in this workspace updates the monthly activity chart."
                className="py-6"
              />
            )}
          </div>
        </Card>

        <Card className="lg:col-span-4 flex flex-col">
          <CardHeader
            title="Upcoming deadlines"
            subtitle="Open tasks with target dates"
            action={<CalendarDays size={17} className="text-slate-400" />}
          />
          <div className="p-4 flex-1">
            {data?.upcomingDeadlines?.length ? (
              <div className="divide-y divide-slate-100">
                {data.upcomingDeadlines.slice(0, 5).map((task) => (
                  <Link
                    key={task.id}
                    to="/tasks"
                    className="flex items-center justify-between gap-3 py-2.5 hover:bg-slate-50 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{task.taskDescription}</p>
                      <p className="text-[11px] text-slate-500 truncate">{task.meetingTitle}</p>
                    </div>
                    <span className="font-mono-metric text-[11px] font-medium text-indigo-600 shrink-0">
                      {shortDate(task.deadlineDate)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Check}
                title="Nothing due soon"
                description="Upcoming action item deadlines will show up here."
                className="py-8"
              />
            )}
          </div>
        </Card>
      </div>

      {/* Recent Meetings */}
      <Card>
        <CardHeader
          title="Recent meetings"
          subtitle="Pick up where your team left off"
          action={
            <Link to="/meetings" className="text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1">
              All meetings <ArrowRight size={13} />
            </Link>
          }
        />
        {!data && !error ? (
          <TableSkeleton rows={4} />
        ) : data?.recentMeetings?.length ? (
          <DataTable columns={columns} rows={data.recentMeetings} />
        ) : (
          <EmptyState
            title="Your first meeting is waiting"
            description="Upload a recording or paste a transcript to create a searchable meeting recap."
            action={
              canEdit && (
                <Link to="/recorder">
                  <Button variant="secondary" size="sm">
                    <Plus size={14} /> Add a meeting
                  </Button>
                </Link>
              )
            }
          />
        )}
      </Card>
    </div>
  );
}
