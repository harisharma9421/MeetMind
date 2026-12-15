import { useState } from 'react';
import { ShieldCheck, Sparkles, Users } from 'lucide-react';
import { api, messageOf } from '../api';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { FormField, inputClassName } from '../components/ui/FormField';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';

export function SettingsPage() {
  const { user } = useAuth();
  const { activeWorkspace, isAdmin, refreshWorkspaces } = useWorkspace();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);

  async function saveWorkspace(e) {
    e.preventDefault();
    setBusy(true);
    const form = new FormData(e.currentTarget);
    try {
      await api.put('/workspaces/current', {
        name: form.get('name'),
        retentionDays: Number(form.get('retentionDays')),
        requireConsentDefault: form.get('requireConsentDefault') === 'on',
      });
      toast?.success('Workspace settings saved.');
      await refreshWorkspaces();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteWorkspace() {
    setBusy(true);
    try {
      await api.delete('/workspaces/current');
      toast?.success('Workspace deleted.');
      setConfirmDeleteWs(false);
      await refreshWorkspaces();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="PREFERENCES & PRIVACY"
        title="Settings"
        description="Account details, workspace retention policy, and external AI processing disclosures."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Users size={18} />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Account profile</h2>
              <p className="text-xs text-slate-500">Authenticated via JWT</p>
            </div>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            <div className="py-3 flex justify-between"><span className="text-slate-500">Name</span><strong>{user?.name || '—'}</strong></div>
            <div className="py-3 flex justify-between"><span className="text-slate-500">Email</span><strong>{user?.email || '—'}</strong></div>
            <div className="py-3 flex justify-between"><span className="text-slate-500">Active workspace role</span><strong>{activeWorkspace?.role || 'Owner'}</strong></div>
          </div>
        </Card>

        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Workspace & privacy policy</h2>
              <p className="text-xs text-slate-500">Configure retention and consent defaults</p>
            </div>
          </div>

          <form onSubmit={saveWorkspace} className="space-y-4">
            <FormField label="Workspace name">
              <input
                name="name"
                defaultValue={activeWorkspace?.name || ''}
                disabled={!isAdmin}
                required
                className={inputClassName}
              />
            </FormField>
            <FormField label="Recording retention (days)">
              <input
                name="retentionDays"
                type="number"
                min={7}
                max={3650}
                defaultValue={activeWorkspace?.retentionDays ?? 90}
                disabled={!isAdmin}
                className={inputClassName}
              />
            </FormField>
            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                name="requireConsentDefault"
                defaultChecked={activeWorkspace?.requireConsentDefault !== false}
                disabled={!isAdmin}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              Require explicit recording consent confirmation on upload
            </label>
            {isAdmin && (
              <Button type="submit" size="sm" loading={busy}>Save workspace settings</Button>
            )}
          </form>
        </Card>

        <Card className="lg:col-span-2 p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Sparkles size={18} />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Responsible AI & external processing disclosure</h2>
              <p className="text-xs text-slate-500">Transparency on where your meeting data is processed</p>
            </div>
          </div>
          <ul className="text-xs text-slate-600 space-y-2 list-disc pl-5">
            <li>Speech transcription runs locally via Hugging Face Whisper inside the FastAPI AI service.</li>
            <li>Transcript embeddings run locally using Hugging Face sentence-transformers and are stored in ChromaDB scoped by workspace/user.</li>
            <li>Summarization and AI assistant responses send retrieved transcript excerpts to GroqCloud LLM APIs; never upload sensitive secrets you do not wish processed by Groq.</li>
            <li>Private user recordings are never used to train models without explicit consent.</li>
          </ul>

          {activeWorkspace?.role === 'Owner' && (
            <div className="mt-4 pt-4 border-t border-rose-100 flex items-center justify-between gap-4">
              <div>
                <strong className="text-xs font-bold text-rose-700 block">Danger zone</strong>
                <span className="text-xs text-slate-500">Delete this workspace and all associated meetings.</span>
              </div>
              <Button variant="danger" size="sm" onClick={() => setConfirmDeleteWs(true)}>
                Delete workspace
              </Button>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmDeleteWs}
        title="Delete workspace?"
        description={`Permanently delete "${activeWorkspace?.name}" and all its meetings, transcripts, summaries, and tasks?`}
        confirmLabel="Delete workspace"
        loading={busy}
        onConfirm={deleteWorkspace}
        onCancel={() => setConfirmDeleteWs(false)}
      />
    </div>
  );
}
