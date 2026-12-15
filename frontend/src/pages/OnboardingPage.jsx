import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, FolderPlus, Mic, Users } from 'lucide-react';
import { api } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { Card, PageHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';

export function OnboardingPage() {
  const { activeWorkspace, projects } = useWorkspace();
  const [counts, setCounts] = useState({ meetings: 0, members: 1 });

  useEffect(() => {
    Promise.all([
      api.get('/meetings').catch(() => ({ data: { meetings: [] } })),
      api.get('/workspaces/current/members').catch(() => ({ data: { members: [] } })),
    ]).then(([mRes, memRes]) => {
      setCounts({
        meetings: (mRes.data.meetings || []).length,
        members: (memRes.data.members || []).length || 1,
      });
    });
  }, [activeWorkspace?.id]);

  const steps = [
    {
      title: 'Create your first project',
      description: 'Group recurring standups, sprint reviews, or client syncs inside a project.',
      done: projects.length > 0,
      to: '/team',
      cta: 'Create project',
      icon: FolderPlus,
    },
    {
      title: 'Invite workspace members',
      description: 'Collaborate with Owner, Admin, Member, and Viewer permissions.',
      done: counts.members > 1,
      to: '/team',
      cta: 'Manage team',
      icon: Users,
    },
    {
      title: 'Capture or upload a meeting',
      description: 'Record audio in your browser, upload MP3/WAV/MP4, or paste a transcript.',
      done: counts.meetings > 0,
      to: '/recorder',
      cta: 'Add meeting',
      icon: Mic,
    },
  ];

  const completed = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="WORKSPACE ONBOARDING"
        title={`Welcome to ${activeWorkspace?.name || 'your workspace'}`}
        description="Complete these setup steps to organize your team's meeting intelligence."
        action={
          <Link to="/">
            <Button variant="secondary">Go to dashboard <ArrowRight size={14} /></Button>
          </Link>
        }
      />

      <Card className="p-6">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Setup checklist</h2>
            <p className="text-xs text-slate-500 mt-0.5">{completed} of {steps.length} completed</p>
          </div>
          <span className="font-mono-metric text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700">
            {Math.round((completed / steps.length) * 100)}%
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {steps.map(({ title, description, done, to, cta, icon: Icon }) => (
            <div
              key={title}
              className={`rounded-xl border p-5 flex flex-col justify-between ${
                done ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200 bg-white'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className={`w-9 h-9 rounded-lg flex items-center justify-center ${done ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-50 text-indigo-600'}`}>
                    <Icon size={18} />
                  </span>
                  {done && <CheckCircle2 size={18} className="text-emerald-600" />}
                </div>
                <h3 className="text-sm font-bold text-slate-900">{title}</h3>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{description}</p>
              </div>
              <div className="mt-4">
                <Link to={to}>
                  <Button variant={done ? 'secondary' : 'primary'} size="sm" className="w-full">
                    {done ? 'Review' : cta} <ArrowRight size={13} />
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
