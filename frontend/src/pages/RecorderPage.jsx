import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCheck,
  FileAudio,
  LoaderCircle,
  Mic,
  Mic2,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';
import { useToast } from '../components/ui/Toast';

const ACCEPTED_EXT_RE = /\.(wav|mp3|mp4|m4a|webm|ogg|flac|aac)$/i;

function chooseMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function extFromMime(mime) {
  if (!mime) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

export function RecorderPage() {
  const navigate = useNavigate();
  const { projects, canEdit } = useWorkspace();
  const toast = useToast();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState('');
  const pendingMeetingIdRef = useRef(null);

  const [qualityMode, setQualityMode] = useState('balanced');
  const [whisperModel, setWhisperModel] = useState('');
  const [language, setLanguage] = useState('');
  const [diarize, setDiarize] = useState(true);
  const [speakerMode, setSpeakerMode] = useState('auto');
  const [expectedSpeakers, setExpectedSpeakers] = useState('');
  const [minSpeakers, setMinSpeakers] = useState('');
  const [maxSpeakers, setMaxSpeakers] = useState('');

  function selectQualityMode(nextMode) {
    setQualityMode(nextMode);
    if (speakerMode !== 'single') {
      setDiarize(nextMode !== 'fast');
    }
  }

  function selectSpeakerMode(nextMode) {
    setSpeakerMode(nextMode);
    if (nextMode === 'single') {
      setDiarize(true);
      setExpectedSpeakers('1');
      setMinSpeakers('');
      setMaxSpeakers('');
    } else if (nextMode === 'auto') {
      setExpectedSpeakers('');
      setMinSpeakers('');
      setMaxSpeakers('');
    } else {
      setDiarize(true);
      if (expectedSpeakers === '1') setExpectedSpeakers('');
    }
  }

  // Browser MediaRecorder state
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function attachFile(nextFile) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(nextFile);
    setPreviewUrl(nextFile ? URL.createObjectURL(nextFile) : '');
  }

  async function startRecording() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Browser MediaRecorder audio capture is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = chooseMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      cancelledRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (cancelledRef.current) {
          chunksRef.current = [];
          return;
        }
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = extFromMime(finalMime);
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const recordedFile = new File([blob], `recording-${Date.now()}.${ext}`, { type: finalMime });
        attachFile(recordedFile);
        toast?.info(`Recording captured as ${ext.toUpperCase()} (${(recordedFile.size / 1024).toFixed(0)} KB).`);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500);
      setRecordSeconds(0);
      setPaused(false);
      setRecording(true);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch (err) {
      setError(`Microphone access denied or unavailable: ${err.message}`);
    }
  }

  function togglePauseRecording() {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording' && typeof rec.pause === 'function') {
      rec.pause();
      if (timerRef.current) clearInterval(timerRef.current);
      setPaused(true);
    } else if (rec.state === 'paused' && typeof rec.resume === 'function') {
      rec.resume();
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      setPaused(false);
    }
  }

  function stopRecording() {
    if (timerRef.current) clearInterval(timerRef.current);
    setRecording(false);
    setPaused(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  function cancelRecording() {
    cancelledRef.current = true;
    stopRecording();
    setRecordSeconds(0);
    toast?.info('Recording discarded.');
  }

  function choose(next) {
    if (next && !ACCEPTED_EXT_RE.test(next.name) && !next.type.startsWith('audio/') && next.type !== 'video/mp4' && next.type !== 'video/webm') {
      setError('Choose a WAV, MP3, MP4, M4A, WebM, OGG, FLAC, or AAC file.');
      return;
    }
    if (next && next.size > 1024 * 1024 * 1024) {
      setError('Files larger than 1024 MB (1 GB) are too large to upload.');
      return;
    }
    setError('');
    pendingMeetingIdRef.current = null;
    attachFile(next || null);
  }

  const stageLabel =
    uploadStage === 'creating'
      ? 'Creating meeting record...'
      : uploadStage === 'uploading'
        ? `Uploading recording (${progress}%)...`
        : uploadStage === 'compressing'
          ? 'Compressing >100 MB recording losslessly to FLAC (zero speech data loss)...'
          : uploadStage === 'saving'
            ? 'Validating and saving recording on server...'
            : uploadStage === 'queuing'
              ? 'Starting background transcription job...'
              : '';

  async function submit(event) {
    event.preventDefault();
    if (!canEdit) {
      setError('Viewer role cannot create meetings.');
      return;
    }
    setBusy(true);
    setError('');
    setProgress(0);
    setUploadStage('creating');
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
      let meetingId = pendingMeetingIdRef.current;
      if (!meetingId) {
        const { data } = await api.post('/meetings', body);
        meetingId = data.meeting.id;
        pendingMeetingIdRef.current = meetingId;
      }
      if (file) {
        setUploadStage('uploading');
        const upload = new FormData();
        upload.append('file', file);
        const uploadRes = await api.post(`/meetings/${meetingId}/upload`, upload, {
          onUploadProgress: (ev) => {
            const pct = ev.total ? Math.round((ev.loaded * 100) / ev.total) : 0;
            setProgress(pct);
            if (pct >= 100) {
              setUploadStage(file.size > 100 * 1024 * 1024 ? 'compressing' : 'saving');
            }
          },
        });
        const comp = uploadRes?.data?.compression;
        if (comp?.compressed) {
          const origMb = (comp.originalSizeBytes / (1024 * 1024)).toFixed(1);
          const compMb = (comp.compressedSizeBytes / (1024 * 1024)).toFixed(1);
          toast?.success(`Losslessly compressed ${origMb} MB -> ${compMb} MB (${String(comp.codec || 'flac').toUpperCase()}, zero data loss).`);
        }
        if (!String(body.transcript || '').trim()) {
          setUploadStage('queuing');
          const transcribePayload = {
            qualityMode,
            model: whisperModel || undefined,
            language: language || undefined,
            diarize,
            speakerMode,
            expectedSpeakers: speakerMode === 'single' ? 1 : (expectedSpeakers ? Number(expectedSpeakers) : undefined),
            minSpeakers: speakerMode === 'multi' && minSpeakers ? Number(minSpeakers) : undefined,
            maxSpeakers: speakerMode === 'multi' && maxSpeakers ? Number(maxSpeakers) : undefined,
          };
          let transcribed = false;
          let lastErr = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              await api.post(`/meetings/${meetingId}/transcribe`, transcribePayload);
              transcribed = true;
              break;
            } catch (err) {
              lastErr = err;
              if (err.response) break;
              await new Promise((r) => setTimeout(r, 1200));
            }
          }
          if (!transcribed) {
            toast?.error(
              `Recording uploaded, but transcription could not start (${messageOf(lastErr)}). Retry from the meeting page.`,
            );
            navigate(`/meeting/${meetingId}`);
            return;
          }
        }
      }
      pendingMeetingIdRef.current = null;
      toast?.success('Meeting created.');
      navigate(`/meeting/${meetingId}`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
      setUploadStage('');
    }
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="CAPTURE A CONVERSATION"
        title="Meeting recorder & upload"
        description="Record directly in your browser (WebM/Opus), upload WAV/MP3/MP4/M4A/WebM/OGG/FLAC/AAC media, or paste an existing transcript."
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
                <p className="text-xs text-slate-500">Capture browser audio, upload compressed/lossless media, or paste transcript text.</p>
              </div>
            </div>

            {/* Browser Audio Recorder */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${recording && !paused ? 'bg-rose-100 text-rose-600 animate-pulse' : 'bg-indigo-100 text-indigo-600'}`}>
                    <Mic size={19} />
                  </span>
                  <div>
                    <strong className="text-xs font-bold text-slate-900 block">
                      {recording ? (paused ? 'Recording paused' : 'Recording microphone audio...') : 'Browser audio recorder'}
                    </strong>
                    <span className="font-mono-metric text-xs text-slate-500">
                      {recording ? `${mm}:${ss} · ${paused ? 'Resume or stop' : 'Click pause or stop when finished'}` : 'Captures WebM/Opus or OGG natively via MediaRecorder'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {recording ? (
                    <>
                      <Button type="button" variant="secondary" size="sm" onClick={togglePauseRecording}>
                        {paused ? <Play size={13} /> : <Pause size={13} />}
                        {paused ? 'Resume' : 'Pause'}
                      </Button>
                      <Button type="button" variant="danger" size="sm" onClick={stopRecording}>
                        <Square size={13} /> Stop
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={cancelRecording}>
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="secondary" size="sm" onClick={startRecording} disabled={!canEdit}>
                      <Mic size={14} /> Start recording
                    </Button>
                  )}
                </div>
              </div>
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
                accept=".wav,.mp3,.mp4,.m4a,.webm,.ogg,.flac,.aac,audio/*,video/mp4,video/webm"
                onChange={(e) => choose(e.target.files?.[0])}
                className="sr-only"
              />
              <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                {file ? <FileAudio size={20} /> : <Upload size={20} />}
              </span>
              <div className="flex-1 min-w-0">
                <strong className="text-xs font-bold text-slate-900 block truncate">
                  {file ? file.name : 'Drop WAV, MP3, MP4, M4A, WebM, OGG, FLAC, or AAC media here'}
                </strong>
                <span className="text-xs text-slate-500">
                  {file
                    ? file.size > 100 * 1024 * 1024
                      ? `${(file.size / (1024 * 1024)).toFixed(2)} MB · Auto lossless FLAC compression (>100 MB, zero data loss)`
                      : `${(file.size / (1024 * 1024)).toFixed(2)} MB ready`
                    : 'Files > 100 MB are losslessly compressed to FLAC (up to 1 GB) · Decoded via PyAV + SciPy'}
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

            {previewUrl && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                  Audio preview
                </span>
                <audio controls src={previewUrl} className="w-full h-9" />
              </div>
            )}

            {/* Transcription & Diarization Options */}
            {file && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Transcription quality mode">
                  <select value={qualityMode} onChange={(e) => selectQualityMode(e.target.value)} className={inputClassName}>
                    <option value="fast">Fast · Whisper Tiny INT8 (~5x real-time)</option>
                    <option value="balanced">Balanced · Whisper Base INT8 (Default)</option>
                    <option value="high_accuracy">High Accuracy · Whisper Small INT8 + Word Timestamps</option>
                  </select>
                </FormField>
                <FormField label="Model override" optional>
                  <select value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)} className={inputClassName}>
                    <option value="">Use quality mode default</option>
                    <option value="tiny">whisper-tiny (fastest CPU)</option>
                    <option value="base">whisper-base (balanced CPU)</option>
                    <option value="small">whisper-small (higher accuracy)</option>
                    <option value="medium">whisper-medium (heavy CPU/GPU)</option>
                  </select>
                </FormField>
                <FormField label="Spoken language" optional>
                  <select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputClassName}>
                    <option value="">Auto-detect (en / hi / mr / multilingual)</option>
                    <option value="en">English (en)</option>
                    <option value="hi">Hindi (hi)</option>
                    <option value="mr">Marathi (mr)</option>
                    <option value="es">Spanish (es)</option>
                    <option value="fr">French (fr)</option>
                    <option value="de">German (de)</option>
                  </select>
                </FormField>
                <div className="space-y-2.5 pt-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={diarize} onChange={(e) => setDiarize(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
                    <span>Identify speakers after transcript is ready</span>
                  </label>
                  {diarize && (
                    <div className="space-y-2">
                      <FormField label="Speaker count mode">
                        <select value={speakerMode} onChange={(e) => selectSpeakerMode(e.target.value)} className={inputClassName}>
                          <option value="auto">Automatic detection (default)</option>
                          <option value="single">Single speaker (Speaker 1 only · fastest)</option>
                          <option value="multi">Multiple speakers (specify exact or range)</option>
                        </select>
                      </FormField>
                      {speakerMode === 'multi' && (
                        <div className="grid grid-cols-3 gap-2">
                          <FormField label="Exact" optional>
                            <input
                              type="number"
                              min={2}
                              max={20}
                              placeholder="Any"
                              value={expectedSpeakers}
                              onChange={(e) => setExpectedSpeakers(e.target.value)}
                              className={inputClassName}
                            />
                          </FormField>
                          <FormField label="Min" optional>
                            <input
                              type="number"
                              min={2}
                              max={20}
                              placeholder="2"
                              value={minSpeakers}
                              onChange={(e) => setMinSpeakers(e.target.value)}
                              className={inputClassName}
                            />
                          </FormField>
                          <FormField label="Max" optional>
                            <input
                              type="number"
                              min={2}
                              max={20}
                              placeholder="5"
                              value={maxSpeakers}
                              onChange={(e) => setMaxSpeakers(e.target.value)}
                              className={inputClassName}
                            />
                          </FormField>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {busy && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-3 text-xs font-semibold text-indigo-950">
                  <span className="flex items-center gap-2">
                    <LoaderCircle size={15} className="animate-spin text-indigo-600 shrink-0" />
                    <span>{stageLabel || 'Processing recording...'}</span>
                  </span>
                  {file && (
                    <strong className="font-mono-metric text-indigo-700 shrink-0">
                      {progress < 100 ? `${progress}%` : 'Processing'}
                    </strong>
                  )}
                </div>
                <div className="h-2 rounded-full bg-indigo-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full bg-indigo-600 transition-all duration-300 ${
                      progress >= 100 ? 'animate-pulse' : ''
                    }`}
                    style={{ width: file ? `${Math.max(progress, 4)}%` : '100%' }}
                  />
                </div>
                <p className="text-[11px] text-indigo-800/80">
                  Keep this tab open until upload and lossless compression finish.
                </p>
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
                rows={6}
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

          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" size="lg" loading={busy} disabled={!canEdit || recording}>
              {busy ? (stageLabel || 'Uploading...') : 'Create meeting'}
              <ArrowRight size={16} />
            </Button>
            {busy && (
              <span className="inline-flex items-center gap-2 text-xs font-medium text-indigo-700">
                <LoaderCircle size={14} className="animate-spin shrink-0" />
                {file && progress < 100
                  ? `Uploading ${(file.size / (1024 * 1024)).toFixed(1)} MB (${progress}%) — do not close this tab`
                  : 'Waiting for server compression & upload confirmation...'}
              </span>
            )}
          </div>
        </div>

        <Card className="lg:col-span-4 p-6 lg:sticky lg:top-24 space-y-4">
          <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Sparkles size={18} />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Private, verifiable workflow</h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Background processing runs via durable jobs with real-time SSE telemetry. All transcripts and speaker labels stay editable.
            </p>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <Mic2 size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Timestamped &amp; Diarized</strong>
                <span className="text-slate-500">Synced segments &amp; speaker attribution</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <Sparkles size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Structured Intelligence</strong>
                <span className="text-slate-500">Decisions, risks &amp; evidence links</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-indigo-600 flex items-center justify-center shrink-0">
                <CheckCheck size={14} />
              </span>
              <div>
                <strong className="block text-slate-900">Subtitle Exports</strong>
                <span className="text-slate-500">SRT, WebVTT, TXT, JSON &amp; PDF</span>
              </div>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-3 flex items-center gap-2 text-[11px] text-emerald-700 font-medium">
            <ShieldCheck size={14} /> Recordings require authenticated workspace access.
          </div>
        </Card>
      </form>
    </div>
  );
}
