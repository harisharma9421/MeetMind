import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateTimeLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

export function NotificationsPage() {
  const { activeWorkspaceId, refreshWorkspaceMeta } = useWorkspace();
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api
      .get('/notifications')
      .then(({ data }) => setItems(data.notifications || []))
      .catch((err) => setError(messageOf(err)));
  }, [activeWorkspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  async function markAllRead() {
    try {
      await api.post('/notifications/read-all');
      toast?.success('All notifications marked as read.');
      load();
      refreshWorkspaceMeta();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function markRead(id) {
    try {
      await api.post(`/notifications/${id}/read`);
      load();
      refreshWorkspaceMeta();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="INBOX & ALERTS"
        title="Notifications"
        description="Invitations, shared meetings, job alerts, and task reminders."
        action={
          items?.some((n) => !n.readAt) && (
            <Button variant="secondary" size="sm" onClick={markAllRead}>
              <CheckCheck size={14} /> Mark all read
            </Button>
          )
        }
      />

      <ErrorState error={error} onRetry={load} />

      <Card>
        {!items ? (
          <TableSkeleton rows={4} />
        ) : items.length ? (
          <div className="divide-y divide-slate-100">
            {items.map((n) => (
              <div
                key={n.id}
                className={`px-5 py-4 flex items-start justify-between gap-4 ${n.readAt ? 'bg-white' : 'bg-indigo-50/40'}`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.readAt ? 'bg-slate-300' : 'bg-indigo-600'}`} />
                  <div className="min-w-0">
                    <strong className="text-sm font-semibold text-slate-900 block">{n.title}</strong>
                    {n.body && <p className="text-xs text-slate-600 mt-0.5">{n.body}</p>}
                    <span className="font-mono-metric text-[11px] text-slate-400 mt-1 block">{dateTimeLabel(n.createdAt)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {n.link && (
                    <Link to={n.link}>
                      <Button variant="secondary" size="sm">Open</Button>
                    </Link>
                  )}
                  {!n.readAt && (
                    <Button variant="ghost" size="sm" onClick={() => markRead(n.id)}>
                      Mark read
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={Bell} title="You're all caught up" description="No notifications yet." />
        )}
      </Card>
    </div>
  );
}
