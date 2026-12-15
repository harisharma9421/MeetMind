import { Link } from 'react-router-dom';
import { ArrowRight, AudioLines, BookOpen, CheckCircle2, Mic, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '../components/ui/Button';

export function LandingPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <AudioLines size={18} />
            </span>
            <span className="font-headline text-lg font-bold tracking-tight">MeetMind</span>
            <span className="font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
              2.0
            </span>
          </Link>
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#capabilities" className="hover:text-slate-900">Capabilities</a>
            <a href="#privacy" className="hover:text-slate-900">Privacy & RBAC</a>
          </nav>
          <div className="flex items-center gap-2.5">
            <Link to="/login">
              <Button variant="ghost" size="sm">Sign in</Button>
            </Link>
            <Link to="/register">
              <Button size="sm">
                Get started <ArrowRight size={14} />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24">
        <div className="max-w-3xl mx-auto text-center">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold border border-indigo-100 mb-5">
            <Sparkles size={13} /> Evidence-grounded meeting intelligence
          </span>
          <h1 className="font-headline text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]">
            Turn every meeting into verified decisions and accountable action.
          </h1>
          <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl mx-auto">
            MeetMind combines Whisper transcription, Groq structured intelligence, local Hugging Face embeddings, and PostgreSQL workspace permissions—keeping every decision and action item grounded in your transcript.
          </p>
          <div className="mt-8 flex items-center justify-center gap-3 flex-wrap">
            <Link to="/register">
              <Button size="lg">
                Create workspace <ArrowRight size={16} />
              </Button>
            </Link>
            <Link to="/login">
              <Button variant="secondary" size="lg">Sign in to workspace</Button>
            </Link>
          </div>
        </div>

        <section id="capabilities" className="mt-20 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-4">
              <Mic size={20} />
            </div>
            <h2 className="text-base font-bold text-slate-900">Whisper Transcription</h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Record in the browser or upload MP3, WAV, and MP4 files. Review, search, and edit transcripts with full ownership control.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-4">
              <CheckCircle2 size={20} />
            </div>
            <h2 className="text-base font-bold text-slate-900">Evidence-Linked Intelligence</h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Extract summaries, decisions, risks, and action items without inventing owners or deadlines. Missing details stay explicitly marked.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center mb-4">
              <BookOpen size={20} />
            </div>
            <h2 className="text-base font-bold text-slate-900">Workspace-Scoped RAG</h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Ask cross-meeting questions grounded in ChromaDB embeddings and PostgreSQL records, strictly isolated by workspace permissions.
            </p>
          </div>
        </section>

        <section id="privacy" className="mt-12 bg-slate-900 text-white rounded-2xl p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
              <ShieldCheck size={22} />
            </div>
            <div>
              <h2 className="text-lg font-bold">Private workspaces & explicit recording consent</h2>
              <p className="text-sm text-slate-300 mt-1 max-w-xl">
                Every recording requires participant consent acknowledgement, role-based access control (Owner, Admin, Member, Viewer), and clean deletion across database, storage, and vector indexes.
              </p>
            </div>
          </div>
          <Link to="/register" className="shrink-0">
            <Button size="lg">Get started</Button>
          </Link>
        </section>
      </main>
    </div>
  );
}
