import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  Clock3,
  FileAudio,
  FileText,
  ListTodo,
  LoaderCircle,
  MessageSquare,
  Mic2,
  Search,
  Settings,
  Share2,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { api, downloadBlob, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel, dateTimeLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { PriorityBadge, StatusBadge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { FormField, inputClassName } from '../components/ui/FormField';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

export function MeetingDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { projects, canEdit } = useWorkspace();
  const toast = useToast();

  const [payload, setPayload] = useState(null);
  const [comments, setComments] = useState([]);
  const [shares, setShares] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [transcript, setTranscript] = useState('');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [editingTranscript, setEditingTranscript] = useState(false);

  const [summaryDraft, setSummaryDraft] = useState(null);
  const [editingSummary, setEditingSummary] = useState(false);
  const [activeTab, setActiveTab] = useState('summary');

  const [editingMeeting, setEditingMeeting] = useState(false);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [commentBody, setCommentBody] = useState('');

  const load = useCallback(async () => {
    try {
      const [meetingRes, commentsRes, sharesRes] = await Promise.all([
        api.get(`/meetings/${id}`),
        api.get(`/meetings/${id}/comments`).catch(() => ({ data: { comments: [] } })),
        api.get(`/meetings/${id}/shares`).catch(() => ({ data: { shares: [] } })),
      ]);
      setPayload(meetingRes.data);
      setTranscript(meetingRes.data.transcript?.transcriptText || '');
      setSummaryDraft(meetingRes.data.summary);
      setComments(commentsRes.data.comments || []);
      setShares(sharesRes.data.shares || []);
      setError('');
    } catch (err) {
      setError(messageOf(err));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const status = payload?.meeting?.processingStatus;
    if (!status || !['transcribing', 'summarizing'].includes(status)) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [payload?.meeting?.processingStatus, load]);

  async function runAction(action, successMessage) {
    setBusy(true);
    setError('');
    try {
      await api.post(`/meetings/${id}/${action}`);
      toast?.success(successMessage);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveTranscript() {
    setBusy(true);
    try {
      await api.put(`/meetings/${id}/transcript`, { transcriptText: transcript });
      setEditingTranscript(false);
      toast?.success('Transcript saved and search index refreshed.');
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveSummary() {
    setBusy(true);
    try {
      const { data } = await api.put(`/meetings/${id}/summary`, summaryDraft);
      setPayload((prev) => ({ ...prev, summary: data.summary }));
      setSummaryDraft(data.summary);
      setEditingSummary(false);
      toast?.success('Summary edits saved.');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveMeeting(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const form = new FormData(event.currentTarget);
      await api.put(`/meetings/${id}`, {
        title: form.get('title'),
        meetingDate: form.get('meetingDate'),
        projectId: form.get('projectId') || null,
        participants: String(form.get('participants') || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setEditingMeeting(false);
      toast?.success('Meeting details updated.');
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    try {
      await api.delete(`/meetings/${id}`);
      toast?.success('Meeting deleted.');
      navigate('/meetings');
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  async function downloadPdf() {
    try {
      const { data } = await api.get(`/meetings/${id}/report/pdf`, { responseType: 'blob' });
      downloadBlob(data, `${payload.meeting.title.replace(/[^a-z0-9-_]+/gi, '-')}-report.pdf`);
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function postComment(e) {
    e.preventDefault();
    if (!commentBody.trim()) return;
    try {
      await api.post(`/meetings/${id}/comments`, { body: commentBody.trim() });
      setCommentBody('');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  async function shareWithMember(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api.post(`/meetings/${id}/shares`, {
        email: form.get('email'),
        permission: form.get('permission'),
      });
      toast?.success('Meeting shared.');
      e.currentTarget.reset();
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    }
  }

  if (error && !payload) {
    return (
      <div className="space-y-4">
        <Link to="/meetings" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-600">
          <ArrowLeft size={14} /> Back to meetings
        </Link>
        <ErrorState error={error} onRetry={load} />
      </div>
    );
  }

  if (!payload) {
    return (
      <Card>
        <TableSkeleton rows={6} />
      </Card>
    );
  }

  const meeting = payload.meeting;
  const summary = summaryDraft || payload.summary;
  const processing = ['transcribing', 'summarizing'].includes(meeting.processingStatus);

  const filteredLines = transcript
    ? transcript.split('\n').filter((line) => !transcriptSearch.trim() || line.toLowerCase().includes(transcriptSearch.toLowerCase()))
    : [];

  return (
    <div className="space-y-5">
      <Link to="/meetings" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-600">
        <ArrowLeft size={14} /> All meetings
      </Link>

      <ErrorState error={error} />

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap mb-2">
            <span className="inline-flex items-center gap-1.5 font-mono-metric text-xs text-slate-500">
              <CalendarDays size={14} /> {dateLabel(meeting.meetingDate)}
            </span>
            <StatusBadge status={meeting.processingStatus} />
            {meeting.language && (
              <span className="font-mono-metric text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 uppercase">
                {meeting.language}
              </span>
            )}
          </div>
          <h1 className="font-headline text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">{meeting.title}</h1>
          <p className="text-xs text-slate-500 mt-1.5 flex items-center gap-1.5">
            <Users size={14} />
            {payload.participants?.length ? payload.participants.join(', ') : 'No participants listed'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canEdit && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditingMeeting(true)}>
                <Settings size={14} /> Edit details
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setSharingOpen(true)}>
                <Share2 size={14} /> Share {shares.length ? `(${shares.length})` : ''}
              </Button>
            </>
          )}
          <Button variant="secondary" size="sm" onClick={downloadPdf}>
            <ArrowDownToLine size={14} /> PDF report
          </Button>
          {canEdit && (
            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} aria-label="Delete meeting" className="text-rose-600 hover:bg-rose-50">
              <Trash2 size={15} />
            </Button>
          )}
        </div>
      </div>

      {meeting.processingError && <ErrorState error={meeting.processingError} />}
      {meeting.indexError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          Semantic search index unavailable: {meeting.indexError}
        </div>
      )}

      {processing && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 flex items-center gap-3 text-xs text-indigo-800">
          <LoaderCircle size={16} className="animate-spin shrink-0" />
          <span className="font-medium">
            {meeting.processingStatus === 'transcribing'
              ? 'Whisper is transcribing your recording...'
              : 'MeetMind is generating the structured summary and action items...'}
          </span>
          <span className="ml-auto text-indigo-500">Auto-refreshing</span>
        </div>
      )}

      {/* Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Transcript Editor & Comments */}
        <div className="lg:col-span-7 space-y-5">
          <Card>
            <CardHeader
              title="Transcript"
              subtitle={payload.transcript?.editedByUser ? 'Reviewed & edited' : payload.transcript ? 'Saved transcript' : 'No transcript yet'}
              action={
                payload.transcript && canEdit && (
                  <div className="flex items-center gap-2">
                    {!editingTranscript && (
                      <Button variant="ghost" size="sm" onClick={() => setEditingTranscript(true)}>
                        Edit transcript
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || processing}
                      onClick={() => runAction('reindex', 'Transcript added to semantic search.')}
                    >
                      Rebuild index
                    </Button>
                  </div>
                )
              }
            />

            <div className="p-5">
              {payload.transcript ? (
                editingTranscript ? (
                  <div className="space-y-3">
                    <textarea
                      className={`${inputClassName} min-h-[280px] font-mono-metric text-xs leading-relaxed`}
                      value={transcript}
                      onChange={(e) => setTranscript(e.target.value)}
                      maxLength={200000}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingTranscript(false);
                          setTranscript(payload.transcript.transcriptText);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button size="sm" loading={busy} onClick={saveTranscript}>
                        Save transcript
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        value={transcriptSearch}
                        onChange={(e) => setTranscriptSearch(e.target.value)}
                        placeholder="Search transcript lines..."
                        className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                    <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/40 p-4 space-y-2 text-xs text-slate-700 leading-relaxed">
                      {filteredLines.length ? (
                        filteredLines.map((line, idx) => (
                          <p key={idx} className="whitespace-pre-wrap">
                            {line || '\u00A0'}
                          </p>
                        ))
                      ) : (
                        <p className="text-slate-400">No transcript lines match "{transcriptSearch}".</p>
                      )}
                    </div>
                  </div>
                )
              ) : (
                <EmptyState
                  icon={FileAudio}
                  title="Transcript needed"
                  description={meeting.audioUrl ? 'Transcribe the uploaded recording to prepare it for AI analysis.' : 'Add a transcript or upload an audio recording.'}
                  action={
                    meeting.audioUrl &&
                    canEdit && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || processing}
                        onClick={() => runAction('transcribe', 'Transcription started.')}
                      >
                        <Mic2 size={14} /> Transcribe recording
                      </Button>
                    )
                  }
                />
              )}
            </div>
          </Card>

          {/* Comments */}
          <Card>
            <CardHeader title="Workspace comments" subtitle={`${comments.length} discussion notes`} />
            <div className="p-5 space-y-4">
              {comments.length ? (
                <div className="space-y-3">
                  {comments.map((c) => (
                    <div key={c.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <strong className="text-slate-900">{c.authorName}</strong>
                        <span className="text-[11px] text-slate-400">{dateTimeLabel(c.createdAt)}</span>
                      </div>
                      <p className="text-xs text-slate-700 whitespace-pre-wrap">{c.body}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">No comments yet.</p>
              )}

              {canEdit && (
                <form onSubmit={postComment} className="flex gap-2">
                  <input
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Add a review note or comment..."
                    className={inputClassName}
                    maxLength={2000}
                  />
                  <Button type="submit" size="sm" disabled={!commentBody.trim()}>
                    <MessageSquare size={14} /> Comment
                  </Button>
                </form>
              )}
            </div>
          </Card>
        </div>

        {/* Right: Tabbed AI Intelligence */}
        <div className="lg:col-span-5 space-y-5">
          <Card>
            <div className="px-4 pt-3 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1">
                {[
                  { key: 'summary', label: 'Summary' },
                  { key: 'decisions', label: `Decisions (${summary?.decisions?.length || 0})` },
                  { key: 'tasks', label: `Tasks (${payload.actionItems?.length || 0})` },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      activeTab === tab.key
                        ? 'border-indigo-600 text-indigo-600'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {summary && activeTab === 'summary' && !editingSummary && canEdit && (
                <Button variant="ghost" size="sm" onClick={() => setEditingSummary(true)}>
                  Edit
                </Button>
              )}
            </div>

            <div className="p-5">
              {activeTab === 'summary' && (
                summary ? (
                  editingSummary ? (
                    <SummaryEditor
                      value={summary}
                      onChange={setSummaryDraft}
                      onSave={saveSummary}
                      onCancel={() => {
                        setEditingSummary(false);
                        setSummaryDraft(payload.summary);
                      }}
                      busy={busy}
                    />
                  ) : (
                    <div className="space-y-4">
                      <p className="text-sm font-medium text-slate-800 leading-relaxed">{summary.shortSummary}</p>
                      {summary.detailedSummary && (
                        <div>
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Detailed summary</h3>
                          <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{summary.detailedSummary}</p>
                        </div>
                      )}
                      {summary.discussionPoints?.length > 0 && (
                        <div>
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Discussion points</h3>
                          <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                            {summary.discussionPoints.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </div>
                      )}
                      {summary.keyTakeaways?.length > 0 && (
                        <div>
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Key takeaways</h3>
                          <ul className="space-y-1.5 text-xs text-slate-700">
                            {summary.keyTakeaways.map((t, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <Check size={14} className="text-emerald-600 mt-0.5 shrink-0" />
                                <span>{t}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {summary.problems?.length > 0 && (
                        <div>
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Problems discussed</h3>
                          <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                            {summary.problems.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </div>
                      )}
                      {summary.futurePlans?.length > 0 && (
                        <div>
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Future plans</h3>
                          <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                            {summary.futurePlans.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </div>
                      )}
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                        <span className="flex items-center gap-1">
                          <Sparkles size={12} className="text-indigo-500" />
                          {summary.userEdited ? 'Reviewed & edited' : 'AI-generated · verify details'}
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            disabled={busy || processing}
                            onClick={() => runAction('summarize', 'Regenerating summary...')}
                            className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                          >
                            Regenerate
                          </button>
                        )}
                      </div>
                    </div>
                  )
                ) : (
                  <EmptyState
                    icon={Sparkles}
                    title="No summary yet"
                    description="Generate structured meeting notes, decisions, and action items from the transcript."
                    action={
                      canEdit && (
                        <Button
                          size="sm"
                          disabled={busy || processing || !transcript.trim()}
                          onClick={() => runAction('summarize', 'Summary generation started.')}
                        >
                          <Sparkles size={14} /> Generate summary
                        </Button>
                      )
                    }
                  />
                )
              )}

              {activeTab === 'decisions' && (
                summary?.decisions?.length ? (
                  <ol className="space-y-3">
                    {summary.decisions.map((item, i) => (
                      <li key={i} className="flex gap-3 text-xs text-slate-700 leading-relaxed">
                        <span className="font-mono-metric text-[11px] font-bold text-indigo-600 pt-0.5">
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState icon={FileText} title="No decisions recorded" description="Decisions appear here after generating a summary." />
                )
              )}

              {activeTab === 'tasks' && (
                payload.actionItems?.length ? (
                  <div className="space-y-2.5">
                    {payload.actionItems.map((task) => (
                      <div key={task.id} className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900">{task.taskDescription}</p>
                          <PriorityBadge priority={task.priority} />
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                          <span className="inline-flex items-center gap-1"><Users size={11} /> {task.assignedTo}</span>
                          <span className="inline-flex items-center gap-1"><Clock3 size={11} /> {task.deadline}</span>
                          <span className="ml-auto font-semibold text-slate-700">{task.status}</span>
                        </div>
                      </div>
                    ))}
                    <Link to="/tasks" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline pt-2">
                      Manage all tasks <ArrowRight size={13} />
                    </Link>
                  </div>
                ) : (
                  <EmptyState icon={CheckCheck} title="No action items yet" description="Extracted tasks will appear after summary generation." />
                )
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Edit Meeting Modal */}
      {editingMeeting && (
        <Modal title="Edit meeting details" onClose={() => setEditingMeeting(false)}>
          <form className="space-y-4" onSubmit={saveMeeting}>
            <FormField label="Meeting title">
              <input name="title" required maxLength={200} defaultValue={meeting.title} className={inputClassName} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Meeting date">
                <input name="meetingDate" type="date" required defaultValue={String(meeting.meetingDate).slice(0, 10)} className={inputClassName} />
              </FormField>
              <FormField label="Project" optional>
                <select name="projectId" defaultValue={meeting.projectId || ''} className={inputClassName}>
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </FormField>
            </div>
            <FormField label="Participants">
              <input name="participants" defaultValue={payload.participants?.join(', ') || ''} placeholder="Names separated by commas" className={inputClassName} />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditingMeeting(false)}>Cancel</Button>
              <Button type="submit" loading={busy}>Save details</Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Share Modal */}
      {sharingOpen && (
        <Modal title="Share meeting" subtitle="Grant view or edit access to another MeetMind user." onClose={() => setSharingOpen(false)}>
          <form onSubmit={shareWithMember} className="space-y-3 mb-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input name="email" type="email" required placeholder="colleague@company.com" className={`${inputClassName} sm:col-span-2`} />
              <select name="permission" defaultValue="view" className={inputClassName}>
                <option value="view">Can view</option>
                <option value="edit">Can edit</option>
              </select>
            </div>
            <Button type="submit" size="sm">Share access</Button>
          </form>
          {shares.length > 0 && (
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <h3 className="text-xs font-bold text-slate-700">Shared with</h3>
              {shares.map((s) => (
                <div key={s.id} className="flex items-center justify-between text-xs py-1">
                  <span>{s.name} ({s.email})</span>
                  <span className="font-mono-metric text-[11px] uppercase px-2 py-0.5 rounded bg-slate-100">{s.permission}</span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this meeting?"
        description="This permanently removes the meeting, uploaded recording, transcript, summary, action items, and search index vectors."
        confirmLabel="Delete meeting"
        loading={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}

function SummaryEditor({ value, onChange, onSave, onCancel, busy }) {
  const field = (key, label, rows = 3) => (
    <FormField label={label} hint="Put each bullet item on a new line.">
      <textarea
        rows={rows}
        className={inputClassName}
        value={
          key === 'shortSummary' || key === 'detailedSummary'
            ? value?.[key] || ''
            : (value?.[key] || []).join('\n')
        }
        onChange={(e) =>
          onChange({
            ...value,
            [key]:
              key === 'shortSummary' || key === 'detailedSummary'
                ? e.target.value
                : e.target.value.split('\n').filter((s) => s.trim()),
          })
        }
      />
    </FormField>
  );

  return (
    <div className="space-y-3">
      {field('shortSummary', 'Short summary', 3)}
      {field('detailedSummary', 'Detailed summary', 4)}
      {field('discussionPoints', 'Discussion points', 3)}
      {field('decisions', 'Decisions', 3)}
      {field('problems', 'Problems', 2)}
      {field('futurePlans', 'Future plans', 2)}
      {field('keyTakeaways', 'Key takeaways', 3)}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" loading={busy} onClick={onSave}>Save changes</Button>
      </div>
    </div>
  );
}
