import { Link } from 'react-router-dom';
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Cpu,
  KanbanSquare,
  MailCheck,
  Mic,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { HoverGrid } from '../components/ui/HoverGrid';

const CAPABILITIES = [
  {
    icon: Mic,
    color: 'bg-blue-50 text-blue-600 border-blue-100',
    title: 'FFmpeg-Free Whisper ASR',
    desc: 'Capture browser audio or upload 8 media formats including 100 MB+ files via lossless PyAV FLAC compression and CPU Faster-Whisper.',
  },
  {
    icon: Users,
    color: 'bg-indigo-50 text-indigo-600 border-indigo-100',
    title: 'WeSpeaker Speaker Diarization',
    desc: 'Automatic, Single-Speaker, Exact Count, and Speaker Range modes with inline speaker renaming and cluster merging.',
  },
  {
    icon: Cpu,
    color: 'bg-violet-50 text-violet-600 border-violet-100',
    title: 'Checkpointed Groq Summarization',
    desc: 'Token-aware Map-Reduce with PostgreSQL chunk checkpoints and automatic 429 TPM rate-limit recovery for hour-long meetings.',
  },
  {
    icon: BookOpen,
    color: 'bg-sky-50 text-sky-600 border-sky-100',
    title: 'Workspace-Scoped RAG Copilot',
    desc: 'Query across meetings or focus a single call using ChromaDB vectors, PostgreSQL segment fallback, and clickable citations.',
  },
  {
    icon: KanbanSquare,
    color: 'bg-emerald-50 text-emerald-600 border-emerald-100',
    title: 'Review-Gated Kanban & Calendar',
    desc: 'AI task suggestions require human approval before entering Backlog, Doing, Review, Done columns and your monthly calendar.',
  },
  {
    icon: MailCheck,
    color: 'bg-amber-50 text-amber-600 border-amber-100',
    title: 'Email Invites & 4-Role RBAC',
    desc: 'Invite teammates by email with secure token join links across Owner, Admin, Member, and Viewer workspace roles.',
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Capture or upload safely',
    desc: 'Confirm recording consent, upload audio or video, and stream real-time PyAV + Whisper progress.',
  },
  {
    step: '02',
    title: 'Diarize & summarize with checkpoints',
    desc: 'Separate speakers cleanly and synthesize decisions, risks, and action items without rate-limit crashes.',
  },
  {
    step: '03',
    title: 'Approve & ship team execution',
    desc: 'Verify AI tasks before publishing them to Kanban, track due dates in Calendar, and search everything via AI.',
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
              <AudioLines size={18} />
            </span>
            <span className="font-headline text-lg font-extrabold tracking-tight text-slate-900">MeetMind</span>
            <span className="font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-100">
              2.0
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <a href="#capabilities" className="hover:text-slate-950 transition-colors">Features</a>
            <a href="#workflow" className="hover:text-slate-950 transition-colors">Workflow</a>
            <a href="#privacy" className="hover:text-slate-950 transition-colors">Security &amp; RBAC</a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link to="/login">
              <Button variant="ghost" size="sm">Sign in</Button>
            </Link>
            <Link to="/register">
              <Button size="sm" className="bg-blue-600 hover:bg-blue-700">
                Get started <ArrowRight size={14} />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Jira-inspired Hero Section with Hover-Only Architectural Grid */}
        <HoverGrid as="section" className="border-b border-slate-100 bg-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold border border-blue-100 mb-5">
                <Sparkles size={13} /> Evidence-grounded meeting intelligence
              </span>
              <h1 className="font-headline text-4xl sm:text-5xl lg:text-[54px] font-extrabold text-slate-950 leading-[1.06] tracking-tight">
                Equip your team to turn every meeting into real execution.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                MeetMind pairs Whisper transcription, WeSpeaker diarization, Groq structured analysis, and ChromaDB RAG inside private, role-controlled workspaces—without inventing owners or deadlines.
              </p>

              <div className="mt-8 flex items-center gap-3 flex-wrap">
                <Link to="/register">
                  <Button size="lg" className="bg-blue-600 hover:bg-blue-700 shadow-sm">
                    Create workspace <ArrowRight size={16} />
                  </Button>
                </Link>
                <Link to="/login">
                  <Button variant="secondary" size="lg">Sign in to workspace</Button>
                </Link>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="text-emerald-600" /> Local-first PostgreSQL &amp; ChromaDB
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="text-emerald-600" /> No external FFmpeg or Redis
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="text-emerald-600" /> Explicit human task approval
                </span>
              </div>
            </div>

            {/* Clean Enterprise Workspace Visual Preview */}
            <div className="lg:col-span-5">
              <HoverGrid className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 shadow-lg shadow-slate-900/5">
                <div className="flex items-center justify-between pb-3.5 border-b border-slate-200/80">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    <span className="text-xs font-bold text-slate-900">Architecture Sync · 57m</span>
                  </div>
                  <span className="font-mono-metric text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                    4 speakers aligned
                  </span>
                </div>

                <div className="mt-4 space-y-2.5">
                  <div className="rounded-xl bg-white border border-slate-200/90 p-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Grounded Decision
                    </div>
                    <p className="text-xs text-slate-800 leading-relaxed">
                      Adopted checkpointed Map-Reduce with 6,800 TPM rolling budget and WeSpeaker ONNX embeddings.
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Backlog', count: 'Approved', tint: 'border-slate-200 bg-white text-slate-700' },
                      { label: 'Doing', count: 'In Review', tint: 'border-blue-200 bg-blue-50/70 text-blue-800' },
                      { label: 'Done', count: 'Verified', tint: 'border-emerald-200 bg-emerald-50/70 text-emerald-800' },
                    ].map((col) => (
                      <div key={col.label} className={`rounded-lg border px-2.5 py-2 ${col.tint}`}>
                        <div className="text-[10px] font-bold uppercase tracking-wider">{col.label}</div>
                        <div className="text-[11px] font-semibold mt-0.5">{col.count}</div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl bg-white border border-slate-200/90 p-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CalendarDays size={15} className="text-blue-600 shrink-0" />
                      <span className="text-xs font-medium text-slate-700 truncate">
                        Source-linked timeline &amp; SRT/VTT/PDF export
                      </span>
                    </div>
                    <span className="font-mono-metric text-[10px] text-emerald-700 font-semibold shrink-0">Ready</span>
                  </div>
                </div>
              </HoverGrid>
            </div>
          </div>
        </HoverGrid>

        {/* Capabilities Grid — Hovering reveals grid strictly inside hovered surface */}
        <section id="capabilities" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
          <div className="max-w-2xl">
            <span className="text-[11px] font-bold uppercase tracking-widest text-blue-600">
              BUILT FOR RELIABILITY
            </span>
            <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-slate-950 mt-2">
              Everything required from audio capture to tracked team action.
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {CAPABILITIES.map((item) => {
              const Icon = item.icon;
              return (
                <HoverGrid
                  key={item.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6 transition-all duration-200 hover:border-blue-300 hover:shadow-md hover:shadow-slate-900/5"
                >
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center mb-4 ${item.color}`}>
                    <Icon size={20} />
                  </div>
                  <h3 className="font-headline text-base font-bold text-slate-900">{item.title}</h3>
                  <p className="text-sm text-slate-600 mt-2 leading-relaxed">{item.desc}</p>
                </HoverGrid>
              );
            })}
          </div>
        </section>

        {/* 3-Step Workflow Strip */}
        <HoverGrid as="section" id="workflow" className="border-y border-slate-200/80 bg-slate-50/70">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {WORKFLOW_STEPS.map((item) => (
                <div key={item.step} className="space-y-2">
                  <span className="font-mono-metric text-xs font-bold text-blue-600">{item.step}</span>
                  <h3 className="font-headline text-lg font-bold text-slate-950">{item.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </HoverGrid>

        {/* Security & RBAC Dark Banner */}
        <section id="privacy" className="max-w-6xl mx-auto px-4 sm:px-6 py-16">
          <HoverGrid
            dark
            className="bg-slate-950 text-white rounded-2xl p-8 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 border border-slate-800"
          >
            <div className="flex items-start gap-4">
              <div className="w-11 h-11 rounded-xl bg-blue-500/20 text-blue-300 flex items-center justify-center shrink-0 border border-blue-400/20">
                <ShieldCheck size={22} />
              </div>
              <div>
                <h2 className="font-headline text-xl font-bold">Private workspaces &amp; explicit recording consent</h2>
                <p className="text-sm text-slate-300 mt-1.5 max-w-xl leading-relaxed">
                  Every recording enforces participant consent, 4-role workspace isolation (Owner, Admin, Member, Viewer), email-verified invitations, and clean cascading deletion across PostgreSQL, uploads, and ChromaDB.
                </p>
              </div>
            </div>
            <Link to="/register" className="shrink-0">
              <Button size="lg" className="bg-blue-600 hover:bg-blue-500">
                Get started <ArrowRight size={16} />
              </Button>
            </Link>
          </HoverGrid>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>MeetMind 2.0 · Local-first AI meeting intelligence</span>
          <div className="flex items-center gap-5">
            <Link to="/login" className="hover:text-slate-900">Sign in</Link>
            <Link to="/register" className="hover:text-slate-900">Create account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
