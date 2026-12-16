import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, AudioLines, ShieldCheck, Sparkles } from 'lucide-react';
import { api, messageOf } from '../api';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';

export function AuthPage({ mode = 'login' }) {
  const [isRegister, setIsRegister] = useState(mode === 'register');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get('redirect') || '';
  const safeRedirect = rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '';

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      const { data } = await api.post(`/auth/${isRegister ? 'register' : 'login'}`, payload);
      const firstWsId = data.workspaceId || data.workspaces?.[0]?.id || '';
      signIn(data.token, data.user, firstWsId);
      navigate(safeRedirect || (isRegister ? '/onboarding' : '/'));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-white">
      <section className="hidden lg:flex flex-col justify-between bg-slate-900 text-white p-12 relative overflow-hidden">
        <Link to="/landing" className="flex items-center gap-2.5 z-10">
          <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
            <AudioLines size={18} />
          </span>
          <span className="font-headline text-lg font-bold">MeetMind</span>
          <span className="font-mono-metric text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200">2.0</span>
        </Link>

        <div className="max-w-md z-10 my-auto">
          <span className="text-xs font-bold uppercase tracking-widest text-indigo-300">
            ENTERPRISE MEETING INTELLIGENCE
          </span>
          <h1 className="font-headline text-4xl font-bold tracking-tight mt-4 leading-tight">
            Turn every conversation into <span className="text-indigo-300">verified next steps.</span>
          </h1>
          <p className="text-sm text-slate-300 mt-4 leading-relaxed">
            Private workspaces for recordings, transcripts, grounded AI summaries, action item tracking, and source-cited Q&A.
          </p>
          <div className="mt-8 p-4 rounded-xl border border-white/10 bg-white/5 flex items-center gap-3">
            <Sparkles size={18} className="text-indigo-300 shrink-0" />
            <div className="text-xs text-slate-200">
              <strong className="block font-semibold">Grounded by design</strong>
              <span className="text-slate-400">Missing owners and dates stay explicitly marked as Not specified.</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400 z-10">Your workspace data stays isolated to authorized members.</p>
      </section>

      <section className="flex flex-col justify-center items-center p-6 sm:p-12 bg-slate-50/50">
        <div className="w-full max-w-sm">
          <Link to="/landing" className="flex lg:hidden items-center gap-2 mb-8">
            <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <AudioLines size={18} />
            </span>
            <span className="font-headline text-lg font-bold text-slate-900">MeetMind 2.0</span>
          </Link>

          <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
            {isRegister ? 'GET STARTED' : 'WELCOME BACK'}
          </span>
          <h2 className="font-headline text-2xl font-bold text-slate-900 mt-1">
            {isRegister ? 'Create your account' : 'Sign in to MeetMind'}
          </h2>
          <p className="text-xs text-slate-500 mt-1 mb-6">
            {isRegister ? 'A personal workspace is provisioned automatically.' : 'Pick up right where your team left off.'}
          </p>

          <ErrorState error={error} />

          <form onSubmit={handleSubmit} className="space-y-4">
            {isRegister && (
              <FormField label="Full name">
                <input name="name" autoComplete="name" placeholder="e.g. Jordan Lee" required minLength={2} className={inputClassName} />
              </FormField>
            )}
            <FormField label="Work email">
              <input name="email" type="email" autoComplete="email" placeholder="you@company.com" required className={inputClassName} />
            </FormField>
            <FormField label="Password">
              <input
                name="password"
                type="password"
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                placeholder="At least 8 characters"
                required
                minLength={8}
                className={inputClassName}
              />
            </FormField>
            <Button type="submit" size="lg" loading={busy} className="w-full">
              {isRegister ? 'Create account' : 'Sign in'}
              <ArrowRight size={16} />
            </Button>
          </form>

          <p className="text-center text-xs text-slate-500 mt-6">
            {isRegister ? 'Already have an account?' : 'New to MeetMind?'}{' '}
            <button
              type="button"
              onClick={() => {
                setIsRegister((v) => !v);
                setError('');
              }}
              className="font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              {isRegister ? 'Sign in' : 'Create an account'}
            </button>
          </p>

          <div className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>JWT authenticated · Role-based workspace isolation</span>
          </div>
        </div>
      </section>
    </main>
  );
}
