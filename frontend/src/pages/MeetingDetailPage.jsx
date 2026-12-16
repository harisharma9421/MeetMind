import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  Clock3,
  Edit3,
  FileAudio,
  FileText,
  GitMerge,
  ListTodo,
  LoaderCircle,
  MessageSquare,
  Mic2,
  Pause,
  Play,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { API_BASE_URL, api, downloadBlob, messageOf } from '../api';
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
import { TaskReviewModal } from '../components/tasks/TaskReviewModal';
import { displayAssignee, displayDeadline, statusLabel, taskTitle } from '../utils/tasks';

function formatTimestamp(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function MeetingDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { activeWorkspaceId, projects, canEdit } = useWorkspace();
  const toast = useToast();

  const [payload, setPayload] = useState(null);
  const [comments, setComments] = useState([]);
  const [shares, setShares] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [transcript, setTranscript] = useState('');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [editingTranscript, setEditingTranscript] = useState(false);
  const [editingSegmentId, setEditingSegmentId] = useState(null);
  const [segmentDraft, setSegmentDraft] = useState('');
  const [renamingSpeakerId, setRenamingSpeakerId] = useState(null);
  const [speakerNameDraft, setSpeakerNameDraft] = useState('');
  const [mergingSpeakers, setMergingSpeakers] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeSourceIds, setMergeSourceIds] = useState(new Set());
  const [diarizeMode, setDiarizeMode] = useState('auto');
  const [diarizeExpected, setDiarizeExpected] = useState('2');
  const [diarizeMin, setDiarizeMin] = useState('2');
  const [diarizeMax, setDiarizeMax] = useState('5');
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewDrafts, setReviewDrafts] = useState([]);
  const [workspaceMembers, setWorkspaceMembers] = useState([]);

  const [summaryDraft, setSummaryDraft] = useState(null);
  const [editingSummary, setEditingSummary] = useState(false);
  const [activeTab, setActiveTab] = useState('summary');

  const [editingMeeting, setEditingMeeting] = useState(false);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [commentBody, setCommentBody] = useState('');

  // Authenticated audio playback & transcript synchronization state
  const audioRef = useRef(null);
  const segmentRefs = useRef({});
  const [mediaBlobUrl, setMediaBlobUrl] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  // Real-time SSE job status + progressive segment streaming state
  const [liveJob, setLiveJob] = useState(null);
  const [streamingSegments, setStreamingSegments] = useState([]);

  const load = useCallback(async () => {
    try {
      const [meetingRes, commentsRes, sharesRes, membersRes] = await Promise.all([
        api.get(`/meetings/${id}`),
        api.get(`/meetings/${id}/comments`).catch(() => ({ data: { comments: [] } })),
        api.get(`/meetings/${id}/shares`).catch(() => ({ data: { shares: [] } })),
        activeWorkspaceId ? api.get(`/workspaces/${activeWorkspaceId}/members`).catch(() => ({ data: { members: [] } })) : Promise.resolve({ data: { members: [] } }),
      ]);
      setPayload(meetingRes.data);
      const mtg = meetingRes.data.meeting;
      if (mtg?.diarizationMode) {
        setDiarizeMode(mtg.diarizationMode === 'multi' ? (mtg.expectedSpeakers ? 'exact' : 'range') : mtg.diarizationMode);
      }
      if (mtg?.expectedSpeakers) setDiarizeExpected(String(mtg.expectedSpeakers));
      if (mtg?.minSpeakers) setDiarizeMin(String(mtg.minSpeakers));
      if (mtg?.maxSpeakers) setDiarizeMax(String(mtg.maxSpeakers));
      setTranscript(meetingRes.data.transcript?.transcriptText || '');
      setSummaryDraft(meetingRes.data.summary);
      setComments(commentsRes.data.comments || []);
      setShares(sharesRes.data.shares || []);
      setWorkspaceMembers(membersRes.data.members || []);
      setError('');
    } catch (err) {
      setError(messageOf(err));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Fetch authenticated audio stream into an object URL for reliable seeking without public URLs
  useEffect(() => {
    const audioUrl = payload?.meeting?.audioUrl;
    if (!audioUrl) {
      setMediaBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return '';
      });
      return;
    }

    let cancelled = false;
    let createdUrl = '';
    api
      .get(`/meetings/${id}/media`, { responseType: 'blob' })
      .then((res) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(res.data);
        setMediaBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      })
      .catch(() => {
        // Optional playback if media file missing on disk
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [id, payload?.meeting?.audioUrl]);

  // Authenticated fetch-based SSE listener for active jobs (JWT stays in Authorization header)
  const latestJob = payload?.jobs?.[0] || null;
  const activeJobId = liveJob?.status && ['queued', 'processing'].includes(liveJob.status)
    ? liveJob.jobId
    : latestJob && ['queued', 'processing'].includes(latestJob.status)
      ? latestJob.id
      : null;

  useEffect(() => {
    const status = payload?.meeting?.processingStatus;
    if (!activeJobId && !['transcribing', 'summarizing'].includes(status)) return;

    const controller = new AbortController();
    let reconnectTimer = null;
    let attempt = 0;

    async function connectSse() {
      const token = localStorage.getItem('meetmind_token');
      const workspaceId = localStorage.getItem('meetmind_workspace_id');
      try {
        const resp = await fetch(`${API_BASE_URL}/meetings/${id}/events`, {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(workspaceId ? { 'x-workspace-id': workspaceId } : {}),
          },
          signal: controller.signal,
        });
        if (!resp.ok || !resp.body) throw new Error('SSE unavailable');

        attempt = 0;
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const evt = JSON.parse(dataLine.slice(5).trim());
              if (evt && Array.isArray(evt.jobs)) {
                const activeSnap = evt.jobs.find((j) => ['queued', 'processing'].includes(j.status)) || evt.jobs[0];
                if (activeSnap?.telemetry) {
                  setLiveJob({ ...activeSnap.telemetry, jobId: activeSnap.id, jobType: activeSnap.jobType, status: activeSnap.status });
                }
              } else if (evt && evt.jobId) {
                setLiveJob((prev) => ({ ...(prev && prev.jobId === evt.jobId ? prev : {}), ...evt }));
                if (evt.segment) {
                  setStreamingSegments((prev) => {
                    if (prev.some((s) => s.segmentIndex === evt.segment.segmentIndex)) return prev;
                    return [...prev, evt.segment];
                  });
                }
                if (evt.stage === 'transcript_ready') {
                  setStreamingSegments([]);
                  load();
                }
                if (['completed', 'failed', 'cancelled'].includes(evt.status)) {
                  setStreamingSegments([]);
                  load();
                }
              }
            } catch {
              // Ignore malformed heartbeat
            }
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          attempt += 1;
          const delayMs = Math.min(1000 * 2 ** attempt, 10000);
          reconnectTimer = setTimeout(connectSse, delayMs);
        }
      }
    }

    connectSse();
    return () => {
      controller.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [id, activeJobId, payload?.meeting?.processingStatus, load]);

  const segments = useMemo(() => payload?.segments || [], [payload?.segments]);

  const activeSegmentId = useMemo(() => {
    if (!segments.length) return null;
    const match = segments.find((seg) => currentTime >= Number(seg.startTime) && currentTime <= Number(seg.endTime));
    return match?.id || null;
  }, [segments, currentTime]);

  useEffect(() => {
    if (!autoScroll || !activeSegmentId) return;
    const el = segmentRefs.current[activeSegmentId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeSegmentId, autoScroll]);

  function seekTo(seconds) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Number(seconds) || 0);
    setCurrentTime(audio.currentTime);
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }

  function changePlaybackRate(rate) {
    setPlaybackRate(rate);
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }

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

  async function cancelCurrentJob(jobId) {
    setBusy(true);
    try {
      await api.post(`/jobs/${jobId}/cancel`);
      toast?.info('Cancellation requested.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function retryJob(jobId) {
    setBusy(true);
    try {
      await api.post(`/jobs/${jobId}/retry`);
      toast?.success('Job re-queued.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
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

  async function saveSegmentEdit(segmentId) {
    setBusy(true);
    try {
      await api.put(`/meetings/${id}/segments/${segmentId}`, { text: segmentDraft });
      setEditingSegmentId(null);
      toast?.success('Segment updated.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function reassignSegmentSpeaker(segmentId, nextSpeakerId) {
    setBusy(true);
    try {
      await api.put(`/meetings/${id}/segments/${segmentId}`, { speakerId: nextSpeakerId || null });
      toast?.success('Segment speaker updated.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function runDiarizeWithMode(modeValue) {
    setBusy(true);
    try {
      const body = modeValue === 'single'
        ? { speakerMode: 'single', expectedSpeakers: 1 }
        : modeValue === 'exact'
          ? { speakerMode: 'exact', expectedSpeakers: Math.max(2, Number(diarizeExpected) || 2) }
          : modeValue === 'range'
            ? {
                speakerMode: 'range',
                minSpeakers: Math.max(2, Number(diarizeMin) || 2),
                maxSpeakers: Math.max(Number(diarizeMin) || 2, Number(diarizeMax) || 5),
              }
            : { speakerMode: 'auto' };
      await api.post(`/meetings/${id}/diarize`, body);
      toast?.success('Speaker detection queued.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function openMergeModal() {
    if ((payload?.speakers || []).length < 2) return;
    const firstId = payload.speakers[0].id;
    setMergeTargetId(firstId);
    setMergeSourceIds(new Set(payload.speakers.slice(1).map((s) => s.id)));
    setMergingSpeakers(true);
  }

  async function submitMergeSpeakers(e) {
    e.preventDefault();
    if (!mergeTargetId || mergeSourceIds.size === 0) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/meetings/${id}/speakers/merge`, {
        targetSpeakerId: mergeTargetId,
        sourceSpeakerIds: Array.from(mergeSourceIds),
      });
      setMergingSpeakers(false);
      toast?.success(data.message || 'Speakers merged.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function openTaskReviewModal() {
    setBusy(true);
    try {
      const { data } = await api.post(`/meetings/${id}/action-items/drafts`);
      setReviewDrafts(data.drafts || []);
      setReviewModalOpen(true);
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveReviewedDrafts(draftPayload) {
    setBusy(true);
    try {
      await Promise.all(
        draftPayload.map((d) => api.put(`/action-items/${d.id}/draft`, d)),
      );
      toast?.success('Drafts saved cleanly (not published to Kanban yet).');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function discardReviewedDraft(draftId) {
    setBusy(true);
    try {
      await api.delete(`/action-items/${draftId}/draft`);
      toast?.info('Draft discarded.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function approveAndPublishTasks(selectedPayload) {
    setBusy(true);
    try {
      const { data } = await api.post('/action-items/approve', {
        meetingId: id,
        items: selectedPayload,
      });
      setReviewModalOpen(false);
      toast?.success(data.message || 'Tasks published to Backlog.');
      setActiveTab('tasks');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveSpeakerRename(speakerId) {
    if (!speakerNameDraft.trim()) return;
    setBusy(true);
    try {
      await api.put(`/meetings/${id}/speakers/${speakerId}`, { displayName: speakerNameDraft.trim() });
      setRenamingSpeakerId(null);
      toast?.success('Speaker label updated across transcript.');
      await load();
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function exportSubtitles(format) {
    try {
      const { data } = await api.get(`/meetings/${id}/transcript/export?format=${format}`, {
        responseType: 'blob',
      });
      const slug = payload.meeting.title.replace(/[^a-z0-9-_]+/gi, '-') || 'transcript';
      downloadBlob(data, `${slug}.${format}`);
    } catch (err) {
      toast?.error(messageOf(err));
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
  const speakers = payload.speakers || [];
  const participation = payload.speakerParticipation || [];
  const totalSpeakingSeconds = participation.reduce((acc, s) => acc + Number(s.speakingSeconds || 0), 0);

  const displayedJobStatus = liveJob?.status || latestJob?.status;
  const processing =
    ['transcribing', 'summarizing'].includes(meeting.processingStatus) ||
    ['queued', 'processing'].includes(displayedJobStatus);

  const filteredSegments = segments.filter((seg) => {
    if (speakerFilter !== 'all' && String(seg.speakerId || '') !== speakerFilter) return false;
    if (transcriptSearch.trim()) {
      const q = transcriptSearch.toLowerCase();
      return (
        String(seg.text || '').toLowerCase().includes(q) ||
        String(seg.speakerLabel || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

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
      {meeting.diarizationStatus && ['failed', 'unavailable'].includes(meeting.diarizationStatus) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Speaker detection {meeting.diarizationStatus}:</strong> {meeting.diarizationError || 'Automatic speaker detection could not finish.'}
          </span>
          {canEdit && meeting.audioUrl && (
            <Button variant="secondary" size="sm" disabled={busy || processing} onClick={() => runDiarizeWithMode(diarizeMode)}>
              Re-detect speakers
            </Button>
          )}
        </div>
      )}
      {meeting.indexError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          Semantic search index unavailable: {meeting.indexError}
        </div>
      )}

      {/* Real-time SSE Background Processing Banner */}
      {(processing || (latestJob && ['failed', 'cancelled', 'paused'].includes(latestJob.status))) && (() => {
        const currentEngine = liveJob?.engine;
        const currentModel = liveJob?.model;
        const currentDevice = liveJob?.device;
        const currentCompute = liveJob?.computeType;
        const audioDur = liveJob?.audioDurationSeconds ?? liveJob?.totalSeconds;
        const processedSec = liveJob?.processedSeconds;
        const elapsedSec = liveJob?.elapsedSeconds;
        const etaSec = liveJob?.etaSeconds;
        const totalChunks = liveJob?.totalChunks ?? latestJob?.telemetry?.totalChunks;
        const completedChunks = liveJob?.completedChunks ?? latestJob?.telemetry?.completedChunks;
        const cachedChunks = liveJob?.cachedChunks ?? latestJob?.telemetry?.cachedChunks;
        const summaryStrategy = liveJob?.strategy ?? latestJob?.telemetry?.strategy;
        const retryWaitSec = liveJob?.retryAfterSeconds;
        const isRateWait = ['waiting_for_api_capacity', 'retrying_rate_limited'].includes(liveJob?.stage);
        const isIndeterminate = Boolean(liveJob?.indeterminate);
        const pctVal = liveJob?.progress ?? latestJob?.progressPct;
        const isSummarizationJob = (liveJob?.jobType || latestJob?.jobType) === 'summarization';

        return (
          <Card className={`p-4 space-y-3 ${isRateWait || displayedJobStatus === 'paused' ? 'border-amber-200 bg-amber-50/70' : 'border-indigo-200 bg-indigo-50/70'}`}>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {processing ? (
                <LoaderCircle size={16} className={`animate-spin shrink-0 ${isRateWait ? 'text-amber-600' : 'text-indigo-600'}`} />
              ) : (
                <FileAudio size={16} className="text-amber-600 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <strong className="text-slate-900">
                    {liveJob?.message ||
                      (displayedJobStatus === 'paused'
                        ? `Summarization paused: ${latestJob?.stageLabel || 'Quota limit reached. Completed excerpts preserved.'}`
                        : displayedJobStatus === 'failed'
                          ? `Processing failed: ${latestJob?.errorMessage || 'Check AI service health'}`
                          : displayedJobStatus === 'cancelled'
                            ? 'Background processing cancelled'
                            : meeting.processingStatus === 'transcribing'
                              ? 'Audio transcription in progress...'
                              : latestJob?.jobType === 'diarization'
                                ? 'Identifying speakers...'
                                : 'Generating structured AI summary and action items...')}
                  </strong>
                  {currentModel && (
                    <span className="font-mono-metric text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-700 uppercase">
                      {isSummarizationJob
                        ? `${summaryStrategy || 'map_reduce'} · ${currentModel}`
                        : `${currentEngine === 'transformers' ? 'Transformers' : 'Faster-Whisper'} · ${currentModel} · ${(currentDevice || 'cpu').toUpperCase()} ${(currentCompute || 'int8').toUpperCase()}`}
                    </span>
                  )}
                </div>
                <span className="font-mono-metric text-[11px] text-slate-600 block mt-0.5">
                  Stage: {liveJob?.stage || latestJob?.stageLabel || meeting.processingStatus}
                  {!isIndeterminate && typeof pctVal === 'number' ? ` · ${pctVal}%` : isIndeterminate ? ' · waiting/preparing...' : ''}
                  {retryWaitSec ? ` · retrying in ${retryWaitSec}s` : ''}
                </span>
              </div>
              {canEdit && processing && (liveJob?.jobId || latestJob?.id) && (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => cancelCurrentJob(liveJob?.jobId || latestJob.id)}>
                  <Square size={12} /> Cancel
                </Button>
              )}
              {canEdit && !processing && latestJob && ['failed', 'cancelled', 'paused'].includes(latestJob.status) && (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => retryJob(latestJob.id)}>
                  <RotateCcw size={12} /> {latestJob.status === 'paused' ? 'Resume job' : `Retry ${latestJob.jobType === 'diarization' ? 'diarization' : 'job'}`}
                </Button>
              )}
            </div>

            {isSummarizationJob && (totalChunks || elapsedSec !== undefined) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Chunks completed</span>
                  <strong className="font-mono-metric text-slate-900">
                    {completedChunks ?? 0} / {totalChunks ?? '—'}
                  </strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Cached checkpoints</span>
                  <strong className="font-mono-metric text-slate-900">{cachedChunks ?? 0}</strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Elapsed time</span>
                  <strong className="font-mono-metric text-slate-900">
                    {elapsedSec !== undefined && elapsedSec !== null ? formatTimestamp(elapsedSec) : '00:00'}
                  </strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Est. remaining</span>
                  <strong className="font-mono-metric text-slate-900">
                    {etaSec !== undefined && etaSec !== null ? formatTimestamp(etaSec) : 'Calculating...'}
                  </strong>
                </div>
              </div>
            )}

            {processing && !isSummarizationJob && (audioDur || elapsedSec !== undefined) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Audio duration</span>
                  <strong className="font-mono-metric text-slate-900">{audioDur ? formatTimestamp(audioDur) : '—'}</strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Processed audio</span>
                  <strong className="font-mono-metric text-slate-900">
                    {processedSec !== undefined && processedSec !== null && audioDur
                      ? `${formatTimestamp(processedSec)} / ${formatTimestamp(audioDur)}`
                      : '—'}
                  </strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Elapsed time</span>
                  <strong className="font-mono-metric text-slate-900">
                    {elapsedSec !== undefined && elapsedSec !== null ? formatTimestamp(elapsedSec) : '00:00'}
                  </strong>
                </div>
                <div className="rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <span className="text-slate-500 block">Est. remaining</span>
                  <strong className="font-mono-metric text-slate-900">
                    {etaSec !== undefined && etaSec !== null ? formatTimestamp(etaSec) : 'Calculating...'}
                  </strong>
                </div>
              </div>
            )}

            {processing && (
              isIndeterminate ? (
                <div className="h-1.5 rounded-full bg-indigo-100 overflow-hidden">
                  <div className="h-full w-1/3 bg-indigo-500 rounded-full animate-pulse" />
                </div>
              ) : typeof pctVal === 'number' ? (
                <div className="h-1.5 rounded-full bg-indigo-100 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(3, pctVal))}%` }}
                  />
                </div>
              ) : null
            )}

            {processing && streamingSegments.length > 0 && (
              <div className="rounded-lg bg-white/90 border border-indigo-100 p-2.5 space-y-1 max-h-28 overflow-y-auto">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 block">
                  Live partial transcript ({streamingSegments.length} segments so far — in progress)
                </span>
                {streamingSegments.slice(-3).map((seg) => (
                  <p key={seg.segmentIndex} className="text-xs text-slate-700">
                    <span className="font-mono-metric text-[10px] text-slate-400 mr-1.5">[{formatTimestamp(seg.startTime)}]</span>
                    {seg.text}
                  </p>
                ))}
              </div>
            )}
          </Card>
        );
      })()}

      {/* Authenticated Audio Sync Player */}
      {mediaBlobUrl && (
        <Card className="p-4 space-y-2.5">
          <audio
            ref={audioRef}
            src={mediaBlobUrl}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" size="sm" onClick={togglePlay} aria-label={playing ? 'Pause audio' : 'Play audio'}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              {playing ? 'Pause' : 'Play'}
            </Button>
            <span className="font-mono-metric text-xs text-slate-600 min-w-[92px]">
              {formatTimestamp(currentTime)} / {formatTimestamp(duration)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={currentTime}
              onChange={(e) => seekTo(Number(e.target.value))}
              aria-label="Audio seek position"
              className="flex-1 min-w-[140px] accent-indigo-600 cursor-pointer"
            />
            <div className="flex items-center gap-1">
              {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => changePlaybackRate(rate)}
                  className={`px-2 py-1 rounded text-[11px] font-mono-metric font-semibold cursor-pointer ${
                    playbackRate === rate
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (audioRef.current) audioRef.current.muted = next;
              }}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>
        </Card>
      )}

      {/* Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Transcript & Speakers */}
        <div className="lg:col-span-7 space-y-5">
          {/* Speaker Management & Participation Panel */}
          {speakers.length > 0 && (
            <Card>
              <CardHeader
                title="Speakers & participation"
                subtitle={`${speakers.length} detected speaker${speakers.length === 1 ? '' : 's'} · rename, merge, or re-run diarization`}
                action={
                  canEdit && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {speakers.length > 1 && (
                        <Button variant="secondary" size="sm" disabled={busy || processing} onClick={openMergeModal}>
                          <GitMerge size={13} /> Merge speakers
                        </Button>
                      )}
                      {meeting.audioUrl && (
                        <div className="inline-flex items-center gap-1.5 flex-wrap">
                          <select
                            aria-label="Speaker detection mode"
                            value={diarizeMode}
                            onChange={(e) => setDiarizeMode(e.target.value)}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700"
                          >
                            <option value="auto">Auto detect</option>
                            <option value="single">Single speaker (1)</option>
                            <option value="exact">Exact count</option>
                            <option value="range">Speaker range</option>
                          </select>
                          {diarizeMode === 'exact' && (
                            <input
                              type="number"
                              min={2}
                              max={20}
                              value={diarizeExpected}
                              onChange={(e) => setDiarizeExpected(e.target.value)}
                              aria-label="Exact speaker count"
                              className="h-8 w-14 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700"
                            />
                          )}
                          {diarizeMode === 'range' && (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={2}
                                max={20}
                                value={diarizeMin}
                                onChange={(e) => setDiarizeMin(e.target.value)}
                                aria-label="Minimum speakers"
                                className="h-8 w-12 rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
                              />
                              <span className="text-[11px] text-slate-400">–</span>
                              <input
                                type="number"
                                min={2}
                                max={20}
                                value={diarizeMax}
                                onChange={(e) => setDiarizeMax(e.target.value)}
                                aria-label="Maximum speakers"
                                className="h-8 w-12 rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
                              />
                            </div>
                          )}
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy || processing}
                            onClick={() => runDiarizeWithMode(diarizeMode)}
                          >
                            Re-detect speakers
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                }
              />
              <div className="p-4 space-y-2.5">
                {speakers.map((spk) => {
                  const stats = participation.find((p) => p.speakerId === spk.id);
                  const pct = totalSpeakingSeconds > 0 && stats
                    ? Math.round((Number(stats.speakingSeconds) / totalSpeakingSeconds) * 100)
                    : 0;
                  return (
                    <div key={spk.id} className="flex flex-wrap items-center justify-between gap-3 text-xs border border-slate-100 rounded-xl px-3 py-2 bg-slate-50/50">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: spk.color || '#6366f1' }} />
                        {renamingSpeakerId === spk.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              value={speakerNameDraft}
                              onChange={(e) => setSpeakerNameDraft(e.target.value)}
                              className="h-7 px-2 rounded border border-slate-300 text-xs bg-white"
                              placeholder="Enter speaker name"
                            />
                            <Button size="sm" disabled={busy} onClick={() => saveSpeakerRename(spk.id)}>Save</Button>
                            <Button variant="ghost" size="sm" onClick={() => setRenamingSpeakerId(null)}>Cancel</Button>
                          </div>
                        ) : (
                          <>
                            <strong className="text-slate-900 truncate">{spk.displayName}</strong>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingSpeakerId(spk.id);
                                  setSpeakerNameDraft(spk.displayName);
                                }}
                                aria-label={`Rename ${spk.displayName}`}
                                className="text-slate-400 hover:text-indigo-600 p-1 cursor-pointer"
                              >
                                <Edit3 size={12} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-3 ml-auto">
                        {stats && (
                          <span className="font-mono-metric text-[11px] text-slate-500">
                            {stats.speakingSeconds}s ({pct}%) · {stats.segmentCount} segs
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <Card>
            <CardHeader
              title="Transcript"
              subtitle={
                segments.length
                  ? `${segments.length} timestamped segments`
                  : payload.transcript?.editedByUser
                    ? 'Reviewed & edited'
                    : payload.transcript
                      ? 'Saved transcript'
                      : 'No transcript yet'
              }
              action={
                payload.transcript && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {['srt', 'vtt', 'txt', 'json'].map((fmt) => (
                      <Button key={fmt} variant="ghost" size="sm" onClick={() => exportSubtitles(fmt)}>
                        .{fmt.toUpperCase()}
                      </Button>
                    ))}
                    {canEdit && !editingTranscript && (
                      <Button variant="ghost" size="sm" onClick={() => setEditingTranscript(true)}>
                        Edit full text
                      </Button>
                    )}
                    {canEdit && meeting.audioUrl && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || processing}
                        onClick={() => runDiarizeWithMode(diarizeMode)}
                      >
                        <Users size={13} /> {speakers.length ? 'Re-detect speakers' : 'Detect speakers'}
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || processing}
                        onClick={() => runAction('reindex', 'Transcript added to semantic search.')}
                      >
                        Rebuild index
                      </Button>
                    )}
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
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          value={transcriptSearch}
                          onChange={(e) => setTranscriptSearch(e.target.value)}
                          placeholder="Search transcript..."
                          className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                        />
                      </div>
                      {speakers.length > 0 && (
                        <select
                          value={speakerFilter}
                          onChange={(e) => setSpeakerFilter(e.target.value)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700"
                        >
                          <option value="all">All speakers</option>
                          {speakers.map((s) => (
                            <option key={s.id} value={s.id}>{s.displayName}</option>
                          ))}
                        </select>
                      )}
                      {segments.length > 0 && mediaBlobUrl && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 px-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoScroll}
                            onChange={(e) => setAutoScroll(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600"
                          />
                          Auto-scroll
                        </label>
                      )}
                    </div>

                    {segments.length > 0 ? (
                      <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/40 p-3 space-y-2 text-xs">
                        {filteredSegments.length ? (
                          filteredSegments.map((seg) => {
                            const isActive = activeSegmentId === seg.id;
                            return (
                              <div
                                key={seg.id}
                                ref={(el) => { segmentRefs.current[seg.id] = el; }}
                                className={`rounded-lg border p-2.5 transition-colors ${
                                  isActive
                                    ? 'border-indigo-400 bg-indigo-50/80'
                                    : 'border-slate-100 bg-white hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => seekTo(seg.startTime)}
                                      className="font-mono-metric text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                                    >
                                      {formatTimestamp(seg.startTime)} – {formatTimestamp(seg.endTime)}
                                    </button>
                                    {seg.speakerLabel && !canEdit && (
                                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: seg.speakerColor || '#6366f1' }} />
                                        {seg.speakerLabel}
                                      </span>
                                    )}
                                    {canEdit && speakers.length > 0 && (
                                      <div className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: seg.speakerColor || '#6366f1' }} />
                                        <select
                                          aria-label="Assign segment speaker"
                                          value={seg.speakerId || ''}
                                          disabled={busy}
                                          onChange={(e) => reassignSegmentSpeaker(seg.id, e.target.value)}
                                          className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-700"
                                        >
                                          <option value="">Unassigned</option>
                                          {speakers.map((spk) => (
                                            <option key={spk.id} value={spk.id}>{spk.displayName}</option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </div>
                                  {canEdit && editingSegmentId !== seg.id && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingSegmentId(seg.id);
                                        setSegmentDraft(seg.text);
                                      }}
                                      className="text-slate-400 hover:text-indigo-600 p-1 cursor-pointer"
                                      aria-label="Edit segment"
                                    >
                                      <Edit3 size={12} />
                                    </button>
                                  )}
                                </div>
                                {editingSegmentId === seg.id ? (
                                  <div className="space-y-2 mt-1.5">
                                    <textarea
                                      rows={2}
                                      value={segmentDraft}
                                      onChange={(e) => setSegmentDraft(e.target.value)}
                                      className={inputClassName}
                                    />
                                    <div className="flex justify-end gap-1.5">
                                      <Button variant="ghost" size="sm" onClick={() => setEditingSegmentId(null)}>Cancel</Button>
                                      <Button size="sm" disabled={busy} onClick={() => saveSegmentEdit(seg.id)}>Save</Button>
                                    </div>
                                  </div>
                                ) : (
                                  <p
                                    onClick={() => mediaBlobUrl && seekTo(seg.startTime)}
                                    className={`text-slate-700 leading-relaxed ${mediaBlobUrl ? 'cursor-pointer' : ''}`}
                                  >
                                    {seg.text}
                                  </p>
                                )}
                              </div>
                            );
                          })
                        ) : (
                          <p className="text-slate-400 p-2">No segments match your filter.</p>
                        )}
                      </div>
                    ) : (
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
                    )}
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
                      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1">
                          <Sparkles size={12} className="text-indigo-500" />
                          {summary.userEdited ? 'Reviewed & edited' : 'AI-generated · verify details'}
                        </span>
                        <div className="flex items-center gap-2.5">
                          {canEdit && (payload.suggestedItems?.length || 0) > 0 && (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={openTaskReviewModal}
                            >
                              <ListTodo size={13} /> Create Tasks ({payload.suggestedItems.length})
                            </Button>
                          )}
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
                <div className="space-y-3">
                  {canEdit && (payload.suggestedItems?.length || 0) > 0 && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="text-xs">
                        <strong className="text-indigo-950 block">
                          {payload.suggestedItems.length} AI action item{payload.suggestedItems.length === 1 ? '' : 's'} detected
                        </strong>
                        <span className="text-indigo-700 text-[11px]">
                          Review, edit owners &amp; due dates before adding to Kanban.
                        </span>
                      </div>
                      <Button size="sm" disabled={busy} onClick={openTaskReviewModal}>
                        <ListTodo size={13} /> Create Tasks ({payload.suggestedItems.length})
                      </Button>
                    </div>
                  )}

                  {payload.actionItems?.length ? (
                    <div className="space-y-2.5">
                      {payload.actionItems.map((task) => (
                        <div key={task.id} className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900">{taskTitle(task)}</p>
                            <PriorityBadge priority={task.priority} />
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                            <span className="inline-flex items-center gap-1"><Users size={11} /> {displayAssignee(task)}</span>
                            <span className="inline-flex items-center gap-1"><Clock3 size={11} /> {displayDeadline(task)}</span>
                            <span className="ml-auto font-semibold text-slate-700">{statusLabel(task.status)}</span>
                          </div>
                        </div>
                      ))}
                      <div className="flex items-center gap-4 pt-2">
                        <Link to="/kanban" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline">
                          Open Kanban board <ArrowRight size={13} />
                        </Link>
                        <Link to="/tasks" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:underline">
                          All action items <ArrowRight size={13} />
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      icon={CheckCheck}
                      title="No published tasks yet"
                      description={
                        (payload.suggestedItems?.length || 0) > 0
                          ? 'Review and approve the detected AI suggestions above to publish them to Kanban.'
                          : 'Generate a summary to extract action item suggestions, or create a task in Action Items.'
                      }
                    />
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Edit Meeting Modal */}
      {editingMeeting && (
        <Modal title="Edit meeting details" onClose={() => setEditingMeeting(false)}>
          <form onSubmit={saveMeeting} className="space-y-4">
            <FormField label="Title">
              <input name="title" defaultValue={meeting.title} required maxLength={200} className={inputClassName} />
            </FormField>
            <FormField label="Date">
              <input type="date" name="meetingDate" defaultValue={String(meeting.meetingDate).slice(0, 10)} required className={inputClassName} />
            </FormField>
            <FormField label="Project">
              <select name="projectId" defaultValue={meeting.projectId || ''} className={inputClassName}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </FormField>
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

      {mergingSpeakers && (
        <Modal
          title="Merge detected speakers"
          subtitle="Consolidate over-split clusters into one speaker without retranscribing."
          onClose={() => setMergingSpeakers(false)}
        >
          <form onSubmit={submitMergeSpeakers} className="space-y-4">
            <FormField label="Keep as primary speaker">
              <select
                value={mergeTargetId}
                onChange={(e) => {
                  const nextTarget = e.target.value;
                  setMergeTargetId(nextTarget);
                  setMergeSourceIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nextTarget);
                    return next;
                  });
                }}
                className={inputClassName}
              >
                {speakers.map((s) => (
                  <option key={s.id} value={s.id}>{s.displayName}</option>
                ))}
              </select>
            </FormField>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700">Speakers to merge into target</span>
              <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5 bg-slate-50/50">
                {speakers
                  .filter((s) => s.id !== mergeTargetId)
                  .map((s) => {
                    const checked = mergeSourceIds.has(s.id);
                    return (
                      <label key={s.id} className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer py-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setMergeSourceIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.id)) next.delete(s.id);
                              else next.add(s.id);
                              return next;
                            });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color || '#6366f1' }} />
                        <span>{s.displayName}</span>
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setMergingSpeakers(false)}>Cancel</Button>
              <Button type="submit" loading={busy} disabled={mergeSourceIds.size === 0}>
                <GitMerge size={14} /> Merge speakers
              </Button>
            </div>
          </form>
        </Modal>
      )}

      <TaskReviewModal
        open={reviewModalOpen}
        meetingTitle={meeting.title}
        initialDrafts={reviewDrafts}
        participants={payload.participants || []}
        members={workspaceMembers}
        busy={busy}
        onClose={() => setReviewModalOpen(false)}
        onSaveDrafts={saveReviewedDrafts}
        onDiscardDraft={discardReviewedDraft}
        onApproveSelected={approveAndPublishTasks}
        onSeekTimestamp={(seconds) => {
          setReviewModalOpen(false);
          if (mediaBlobUrl) seekTo(seconds);
        }}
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
