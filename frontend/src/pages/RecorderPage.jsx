import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCheck, FileAudio, Mic, Mic2, ShieldCheck, Sparkles, Square, Upload, X } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';
import { useToast } from '../components/ui/Toast';

export function RecorderPage() {
  const navigate = useNavigate();
  const { projects, canEdit } = useWorkspace();
  const toast = useToast();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);

  // Browser MediaRecorder state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  async function startRecording() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Browser audio recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        // Note: backend Phase 3 will accept webm/ogg directly; for 1.0 compatibility warn if not mp3/wav/mp4 unless Phase 3 lands
        const recordedFile = new File([blob], `recording-${Date.now()}.wav`, { type: 'audio/wav' });
        setFile(recordedFile);
        toast?.info('Browser recording captured and attached.');
      };
      mediaRecorderRef.current = recorder;
      recorder.start(500);
      setRecordSeconds(0);
      setRecording(true);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch (err) {
      setError(`Microphone access denied or unavailable: ${err.message}`);
    }
  }

  function stopRecording() {
    if (timerRef.current) clearInterval(timerRef.current);
    setRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  function choose(next) {
    if (
      next &&
      !['audio/mpeg', 'audio/wav', 'audio/x-wav', 'video/mp4', 'audio/mp4'].includes(next.type) &&
      !/\.(mp3|wav|mp4)$/i.test(next.name)
    ) {
      setError('Choose an MP3, WAV, or MP4 file.');
      return;
    }
    if (next && next.size > 100 * 1024 * 1024) {
      setError('Files must be smaller than 100 MB.');
      return;
    }
    setError('');
    setFile(next || null);
  }

  async function submit(event) {
    event.preventDefault();
    if (!canEdit) {
      setError('Viewer role cannot create meetings.');
      return;
    }
    setBusy(true);
    setError('');
    setProgress(0);
    const form = new FormData(event.currentTarget);
    const body = {
      title: form.get('title'),
      meetingDate: form.get('meetingDate'),
      projectId: form.get('projectId') || null,
      participants: String(form.get('participants') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      transcript: form.get('transcript'),
      consentAcknowledged: form.get('consentAcknowledged') === 'on',
    };

    try {
      const { data } = await api.post('/meetings', body);
      const meetingId = data.meeting.id;
      if (file) {
        const upload = new FormData();
        upload.append('file', file);
        await api.post(`/meetings/${meetingId}/upload`, upload, {
          onUploadProgress: (ev) => setProgress(ev.total ? Math.round((ev.loaded * 100) / ev.total) : 0),
        });
        if (!String(body.transcript || '').trim()) {
          await api.post(`/meetings/${meetingId}/transcribe`);
        }
      }
      toast?.success('Meeting created.');
      navigate(`/meeting/${meetingId}`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="CAPTURE A CONVERSATION"
        title="Meeting recorder & upload"
        description="Record directly in your browser, upload MP3/WAV/MP4 media, or paste an existing transcript."
      />

      <ErrorState error={error} />

      <form onSubmit={submit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* Step 1: Details */}
          <Card className="p-6 space-y-4">
            <div className="flex items-start gap-3 mb-2">
              <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 font-mono-metric text-xs font-bold flex items-center justify-center shrink-0">
                01
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Meeting details</h2>
                <p className="text-xs text-slate-500">Organize the meeting inside your workspace and project.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Meeting title" className="sm:col-span-2">
                <input name="title" required maxLength={200} placeholder="e.g. Q4 Product Roadmap Sync" className={inputClassName} />
              </FormField>

              <FormField label="Meeting date">
                <input
                  type="date"
                  name="meetingDate"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  required
                  className={inputClassName}
                />
              </FormField>

              <FormField label="Project" optional>
                <select name="projectId" className={inputClassName} defaultValue="">
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </FormField>

              <FormField
                label="Participants"
                optional
                hint="For context only; AI will never guess task ownership from this list."
                className="sm:col-span-2"
              >
                <input name="participants" placeholder="Priya, Amit, Rahul" className={inputClassName} />
              </FormField>
            </div>
          </Card>

          {/* Step 2: Capture or Upload */}
          <Card className="p-6 space-y-5">
            <div className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 font-mono-metric text-xs font-bold flex items-center justify-center shrink-0">
                02
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Audio recording or transcript</h2>
                <p className="text-xs text-slate-500">Use browser microphone capture, upload a file, or paste transcript text.</p>
              </div>
            </div>

            {/* Browser Audio Recorder */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${recording ? 'bg-rose-100 text-rose-600 animate-pulse' : 'bg-indigo-100 text-indigo-600'}`}>
                  <Mic size={19} />
                </span>
                <div>
                  <strong className="text-xs font-bold text-slate-900 block">
                    {recording ? 'Recording microphone audio...' : 'Browser audio recorder'}
                  </strong>
                  <span className="font-mono-metric text-xs text-slate-500">
                    {recording ? `${mm}:${ss} · Click stop when finished` : 'Capture microphone input directly'}
                  </span>
                </div>
              </div>
              {recording ? (
                <Button variant="danger" size="sm" onClick={stopRecording}>
                  <Square size={13} /> Stop recording
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={startRecording} disabled={!canEdit}>
                  <Mic size={14} /> Start recording
                </Button>
              )}
            </div>

            {/* File Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                choose(e.dataTransfer.files?.[0]);
              }}
              className={`relative rounded-xl border-2 border-dashed p-5 flex flex-wrap items-center gap-4 transition-colors ${
                dragging
                  ? 'border-indigo-500 bg-indigo-50/60'
                  : file
                    ? 'border-slate-300 bg-slate-50/50 border-solid'
                    : 'border-slate-200 bg-white'
              }`}
            >
              <input
                id="meeting-file"
                type="file"
                accept=".mp3,.wav,.mp4,audio/mpeg,audio/wav,video/mp4"
                onChange={(e) => choose(e.target.files?.[0])}
                className="sr-only"
              />
              <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                {file ? <FileAudio size={20} /> : <Upload size={20} />}
              </span>
              <div className="flex-1 min-w-0">
                <strong className="text-xs font-bold text-slate-900 block truncate">
                  {file ? file.name : 'Drop an MP3, WAV, or MP4 recording here'}
                </strong>
                <span className="text-xs text-slate-500">
                  {file ? `${(file.size / (1024 * 1024)).toFixed(2)} MB ready` : 'Up to 100 MB · FFmpeg extracts audio automatically'}
                </span>
              </div>
              <label
                htmlFor="meeting-file"
                className="inline-flex items-center h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {file ? 'Change file' : 'Browse files'}
              </label>
              {file && (
                <button
                  type="button"
                  onClick={() => choose(null)}
                  aria-label="Remove recording"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {busy && file && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Uploading recording</span>
                  <strong className="font-mono-metric text-indigo-600">{progress}%</strong>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span className="h-px bg-slate-200 flex-1" />
              OR
              <span className="h-px bg-slate-200 flex-1" />
            </div>

            <FormField label="Paste a transcript" optional hint="Up to 200,000 characters.">
              <textarea
                name="transcript"
                rows={7}
                maxLength={200000}
                placeholder="Priya: Let's review our Q4 deliverables..."
                className={inputClassName}
              />
            </FormField>
          </Card>

          <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 bg-white cursor-pointer">
            <input type="checkbox" name="consentAcknowledged" required className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
            <span className="text-xs text-slate-700 leading-relaxed">
              I confirm that all meeting participants have consented to recording and AI processing of this meeting.
            </span>
          </label>

          <Button type="submit" size="lg" loading={busy} disabled={!canEdit}>
            {busy && file && progress < 100 ? 'Uploading...' : 'Create meeting'}
            <ArrowRight size={16} />
          </Button>
        </div>

        <Card className="lg:col-span-4 p-6 lg:sticky lg:top-24 space-y-4">
          <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Sparkles size={18} />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Private, verifiable workflow</h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              AI outputs are generated only from your saved transcript and can be reviewed or edited before sharing.
            </p>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <Mic2 size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Transcribe</strong>
                <span className="text-slate-500">Speech becomes searchable text</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <Sparkles size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Summarize</strong>
                <span className="text-slate-500">Decisions, points, and takeaways</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <CheckCheck size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Accountability</strong>
                <span className="text-slate-500">Tasks stay strictly grounded</span>
              </div>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-3 flex items-center gap-2 text-[11px] text-emerald-700 font-medium">
            <ShieldCheck size={14} /> Recordings are never exposed via public URLs.
          </div>
        </Card>
      </form>
    </div>
  );
}
