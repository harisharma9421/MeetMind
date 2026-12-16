import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, FolderPlus, Mail, RefreshCw, Shield, Trash2, UserPlus, Users, XCircle } from 'lucide-react';
import { api, messageOf } from '../api';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateTimeLabel, initials } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { RoleBadge } from '../components/ui/Badge';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

export function TeamPage() {
  const { user } = useAuth();
  const { activeWorkspace, isAdmin, canEdit, projects, refreshWorkspaceMeta, refreshWorkspaces, selectWorkspace } = useWorkspace();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [smtpStatus, setSmtpStatus] = useState(null);
  const [teams, setTeams] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inviteResult, setInviteResult] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [joinToken, setJoinToken] = useState(() => searchParams.get('invite') || '');
  const [joining, setJoining] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [tab, setTab] = useState('members');

  useEffect(() => {
    const urlToken = searchParams.get('invite');
    if (urlToken) {
      setJoinToken(urlToken);
      setTab('members');
    }
  }, [searchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [mRes, tRes, aRes] = await Promise.all([
        api.get('/workspaces/current/members'),
        api.get('/workspaces/current/teams'),
        isAdmin ? api.get('/workspaces/current/audit-logs').catch(() => ({ data: { auditLogs: [] } })) : Promise.resolve({ data: { auditLogs: [] } }),
      ]);
      setMembers(mRes.data.members || []);
      setInvitations(mRes.data.invitations || []);
      setSmtpStatus(mRes.data.smtp || null);
      setTeams(tRes.data.teams || []);
      setAuditLogs(aRes.data.auditLogs || []);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace?.id, isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  async function copyText(key, value) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      toast?.error('Could not copy automatically. Copy the text manually.');
    }
  }

  async function invite(e) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    setInviting(true);
    try {
      const { data } = await api.post('/workspaces/current/invitations', {
        email: form.get('email'),
        role: form.get('role'),
      });
      setInviteResult({
        token: data.inviteToken || '',
        url: data.inviteUrl || '',
        emailDelivery: data.emailDelivery || null,
      });
      formEl.reset();
      if (data.emailDelivery?.sent) {
        toast?.success(`Invite email sent to ${data.emailDelivery.recipient}.`);
      } else {
        toast?.success('Invitation created. Check email delivery notice or share token.');
      }
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setInviting(false);
    }
  }

  async function resendInvite(invitationId) {
    try {
      const { data } = await api.post(`/workspaces/current/invitations/${invitationId}/resend`);
      setInviteResult({
        token: data.inviteToken || '',
        url: data.inviteUrl || '',
        emailDelivery: data.emailDelivery || null,
      });
      if (data.emailDelivery?.sent) {
        toast?.success(`Invite email resent to ${data.emailDelivery.recipient}.`);
      } else {
        toast?.success('Invite token refreshed.');
      }
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function revokeInvite(invitationId) {
    try {
      await api.delete(`/workspaces/current/invitations/${invitationId}`);
      toast?.success('Invitation revoked.');
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function acceptInvite(e) {
    e.preventDefault();
    if (!joinToken.trim() || joining) return;
    setJoining(true);
    try {
      const { data } = await api.post('/workspaces/invitations/accept', { token: joinToken.trim() });
      setJoinToken('');
      if (searchParams.get('invite')) {
        const next = new URLSearchParams(searchParams);
        next.delete('invite');
        setSearchParams(next, { replace: true });
      }
      toast?.success(data.message || 'Joined workspace.');
      await refreshWorkspaces();
      if (data.workspaceId) {
        selectWorkspace(data.workspaceId);
      }
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setJoining(false);
    }
  }

  async function changeRole(userId, role) {
    try {
      await api.patch(`/workspaces/current/members/${userId}`, { role });
      toast?.success('Member role updated.');
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function removeMember(userId) {
    try {
      await api.delete(`/workspaces/current/members/${userId}`);
      toast?.success('Member removed.');
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function createProject(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api.post('/workspaces/current/projects', {
        name: form.get('name'),
        description: form.get('description'),
      });
      e.currentTarget.reset();
      toast?.success('Project created.');
      refreshWorkspaceMeta();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function createTeam(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api.post('/workspaces/current/teams', {
        name: form.get('name'),
        description: form.get('description'),
      });
      e.currentTarget.reset();
      toast?.success('Team created.');
      load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="COLLABORATIVE WORKSPACE"
        title="Team, projects & access"
        description={`Manage members, projects, teams, and permissions for ${activeWorkspace?.name || 'your workspace'}.`}
      />

      <ErrorState error={error} onRetry={load} />

      <div className="flex items-center gap-1 border-b border-slate-200">
        {[
          { key: 'members', label: 'Members & Invites' },
          { key: 'projects', label: `Projects (${projects.length})` },
          { key: 'teams', label: `Teams (${teams.length})` },
          ...(isAdmin ? [{ key: 'audit', label: 'Audit Logs' }] : []),
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              tab === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8">
            <CardHeader title="Workspace members" subtitle={`${members.length} active members`} />
            {loading ? (
              <TableSkeleton rows={3} />
            ) : (
              <div className="divide-y divide-slate-100">
                {members.map((m) => (
                  <div key={m.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center justify-center shrink-0">
                        {initials(m.name)}
                      </span>
                      <div className="min-w-0">
                        <strong className="text-xs font-bold text-slate-900 block truncate">{m.name}</strong>
                        <span className="text-[11px] text-slate-500 truncate block">{m.email}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isAdmin && m.userId !== user?.id && m.role !== 'Owner' ? (
                        <>
                          <select
                            aria-label={`Role for ${m.name}`}
                            value={m.role}
                            onChange={(e) => changeRole(m.userId, e.target.value)}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                          >
                            <option value="Admin">Admin</option>
                            <option value="Member">Member</option>
                            <option value="Viewer">Viewer</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => removeMember(m.userId)}
                            aria-label={`Remove ${m.name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : (
                        <RoleBadge role={m.role} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="lg:col-span-4 space-y-5">
            {isAdmin && (
              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <UserPlus size={16} className="text-indigo-600" /> Invite collaborator
                  </h3>
                  {smtpStatus && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        smtpStatus.configured
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                      title={smtpStatus.configured ? `SMTP ready via ${smtpStatus.host}` : 'Configure SMTP_HOST, SMTP_USER, SMTP_PASS in backend/.env'}
                    >
                      <Mail size={10} />
                      {smtpStatus.configured ? 'SMTP ready' : 'SMTP off'}
                    </span>
                  )}
                </div>

                <form onSubmit={invite} className="space-y-3">
                  <FormField label="Email">
                    <input name="email" type="email" required placeholder="teammate@company.com" className={inputClassName} />
                  </FormField>
                  <FormField label="Role">
                    <select name="role" defaultValue="Member" className={inputClassName}>
                      <option value="Member">Member (create & edit)</option>
                      <option value="Admin">Admin (manage team & settings)</option>
                      <option value="Viewer">Viewer (read-only)</option>
                    </select>
                  </FormField>
                  <Button type="submit" size="sm" loading={inviting} className="w-full">
                    <Mail size={14} /> Send invite email
                  </Button>
                </form>

                {inviteResult && (
                  <div className="rounded-lg border p-3 text-[11px] space-y-2 bg-slate-50 border-slate-200 text-slate-800">
                    {inviteResult.emailDelivery?.sent ? (
                      <p className="text-emerald-700 font-semibold">
                        Email sent to {inviteResult.emailDelivery.recipient} with the invite token and link.
                      </p>
                    ) : (
                      <p className="text-amber-700 font-medium leading-relaxed">
                        {inviteResult.emailDelivery?.reason || 'SMTP email was not delivered.'}
                      </p>
                    )}

                    {inviteResult.token && (
                      <div className="rounded bg-white border border-slate-200 p-2">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-semibold text-slate-600">Invite token</span>
                          <button
                            type="button"
                            onClick={() => copyText('token', inviteResult.token)}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                          >
                            {copiedKey === 'token' ? <Check size={11} /> : <Copy size={11} />}
                            {copiedKey === 'token' ? 'Copied' : 'Copy token'}
                          </button>
                        </div>
                        <code className="block break-all text-[11px] text-slate-900">{inviteResult.token}</code>
                      </div>
                    )}

                    {inviteResult.url && (
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[10px] text-slate-500 truncate">{inviteResult.url}</span>
                        <button
                          type="button"
                          onClick={() => copyText('url', inviteResult.url)}
                          className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                        >
                          {copiedKey === 'url' ? <Check size={11} /> : <Copy size={11} />}
                          {copiedKey === 'url' ? 'Copied' : 'Copy link'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {invitations.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <span className="text-[11px] font-semibold text-slate-500">Pending invites ({invitations.length})</span>
                    {invitations.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="truncate flex-1">{inv.email}</span>
                        <RoleBadge role={inv.role} />
                        <button
                          type="button"
                          onClick={() => resendInvite(inv.id)}
                          title="Refresh token & resend email"
                          aria-label={`Resend invite to ${inv.email}`}
                          className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                        >
                          <RefreshCw size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => revokeInvite(inv.id)}
                          title="Revoke invitation"
                          aria-label={`Revoke invite for ${inv.email}`}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <XCircle size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Shield size={16} className="text-emerald-600" /> Join with invite token
              </h3>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Signed in as <strong className="text-slate-700">{user?.email}</strong>. Paste the token or invite link from your email to join.
              </p>
              <form onSubmit={acceptInvite} className="space-y-2.5">
                <input
                  name="token"
                  value={joinToken}
                  onChange={(e) => setJoinToken(e.target.value)}
                  required
                  placeholder="Paste invite token or invite URL"
                  className={inputClassName}
                />
                <Button type="submit" variant="secondary" size="sm" loading={joining} className="w-full">
                  Join workspace
                </Button>
              </form>
            </Card>
          </div>
        </div>
      )}

      {tab === 'projects' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 divide-y divide-slate-100">
            <CardHeader title="Projects" subtitle="Organize meetings by initiative or client" />
            {projects.length ? (
              projects.map((p) => (
                <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm font-semibold text-slate-900">{p.name}</strong>
                    {p.description && <p className="text-xs text-slate-500 mt-0.5">{p.description}</p>}
                  </div>
                  <span className="font-mono-metric text-xs text-slate-500">{p.meetingCount ?? 0} meetings</span>
                </div>
              ))
            ) : (
              <p className="p-6 text-xs text-slate-500">No projects yet.</p>
            )}
          </Card>

          {canEdit && (
            <Card className="lg:col-span-4 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FolderPlus size={16} className="text-indigo-600" /> New project
              </h3>
              <form onSubmit={createProject} className="space-y-3">
                <FormField label="Project name">
                  <input name="name" required minLength={2} maxLength={140} placeholder="e.g. Q4 Launch" className={inputClassName} />
                </FormField>
                <FormField label="Description" optional>
                  <textarea name="description" rows={3} className={inputClassName} />
                </FormField>
                <Button type="submit" size="sm" className="w-full">Create project</Button>
              </form>
            </Card>
          )}
        </div>
      )}

      {tab === 'teams' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 divide-y divide-slate-100">
            <CardHeader title="Teams" subtitle="Sub-groups inside this workspace" />
            {teams.length ? (
              teams.map((t) => (
                <div key={t.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm font-semibold text-slate-900">{t.name}</strong>
                    {t.description && <p className="text-xs text-slate-500 mt-0.5">{t.description}</p>}
                  </div>
                  <span className="font-mono-metric text-xs text-slate-500">{t.members?.length ?? 0} members</span>
                </div>
              ))
            ) : (
              <p className="p-6 text-xs text-slate-500">No teams created yet.</p>
            )}
          </Card>

          {isAdmin && (
            <Card className="lg:col-span-4 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Users size={16} className="text-indigo-600" /> New team
              </h3>
              <form onSubmit={createTeam} className="space-y-3">
                <FormField label="Team name">
                  <input name="name" required minLength={2} maxLength={120} placeholder="e.g. Platform Engineering" className={inputClassName} />
                </FormField>
                <FormField label="Description" optional>
                  <textarea name="description" rows={2} className={inputClassName} />
                </FormField>
                <Button type="submit" size="sm" className="w-full">Create team</Button>
              </form>
            </Card>
          )}
        </div>
      )}

      {tab === 'audit' && isAdmin && (
        <Card>
          <CardHeader title="Workspace audit log" subtitle="Security & governance activity trail" />
          <div className="divide-y divide-slate-100">
            {auditLogs.length ? (
              auditLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <strong className="font-mono-metric text-indigo-700">{log.action}</strong>
                    <span className="text-slate-600 ml-2">by {log.actorName || log.actorEmail || 'System'}</span>
                    <span className="text-slate-400 ml-2">({log.resourceType})</span>
                  </div>
                  <span className="font-mono-metric text-[11px] text-slate-400">{dateTimeLabel(log.createdAt)}</span>
                </div>
              ))
            ) : (
              <p className="p-6 text-xs text-slate-500">No audit events recorded yet.</p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
