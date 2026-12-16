import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  MailCheck,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api, messageOf } from '../api';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ErrorState';
import { FormField, inputClassName } from '../components/ui/FormField';
import { HoverGrid } from '../components/ui/HoverGrid';
import { PasswordStrength } from '../components/ui/PasswordStrength';

export function AuthPage({ mode = 'login' }) {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') || searchParams.get('reset') || '';
  const [view, setView] = useState(() => (initialToken || mode === 'reset' ? 'reset' : mode));
  const [showPassword, setShowPassword] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resetToken, setResetToken] = useState(initialToken);
  const { signIn } = useAuth();
  const navigate = useNavigate();

  const rawRedirect = searchParams.get('redirect') || '';
  const safeRedirect = rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '';
  const hasInviteRedirect = safeRedirect.includes('invite=');

  useEffect(() => {
    const t = searchParams.get('token') || searchParams.get('reset') || '';
    if (t) {
      setResetToken(t);
      setView('reset');
    } else {
      setView(mode);
    }
    setPasswordDraft('');
    setError('');
  }, [mode, searchParams]);

  function switchView(next) {
    setView(next);
    setPasswordDraft('');
    setError('');
    setNotice('');
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const isRegister = view === 'register';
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

  async function handleForgotSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const email = new FormData(event.currentTarget).get('email');
    try {
      const { data } = await api.post('/auth/forgot-password', { email });
      if (data.emailDelivery && data.emailDelivery.configured === false) {
        setError(data.message);
      } else {
        setNotice(data.message || 'Check your inbox for password reset instructions.');
      }
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    const confirmPassword = String(form.get('confirmPassword') || '');
    if (password !== confirmPassword) {
      setBusy(false);
      setError('Passwords do not match.');
      return;
    }
    try {
      const { data } = await api.post('/auth/reset-password', {
        token: resetToken.trim(),
        password,
      });
      setResetToken('');
      setView('login');
      setNotice(data.message || 'Password updated. Sign in with your new password.');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const isAuthMode = view === 'login' || view === 'register';

  return (
    <main className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white">
      {/* Left Enterprise Brand Showcase with Bold Hover-Only Architectural Grid */}
      <HoverGrid
        as="section"
        dark
        className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-slate-950 text-white p-12 border-r border-slate-800"
      >
        <Link to="/landing" className="flex items-center gap-2.5 w-fit">
          <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <AudioLines size={18} />
          </span>
          <span className="font-headline text-lg font-extrabold tracking-tight">MeetMind</span>
          <span className="font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-200 border border-blue-400/20">
            2.0
          </span>
        </Link>

        <div className="max-w-md my-auto space-y-6">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-widest text-blue-300">
              COLLABORATIVE MEETING WORKSPACE
            </span>
            <h1 className="font-headline text-4xl font-extrabold tracking-tight mt-3 leading-[1.08]">
              Turn every conversation into <span className="text-blue-400">verified next steps.</span>
            </h1>
            <p className="text-sm text-slate-300 mt-4 leading-relaxed">
              Keep transcripts, speaker attribution, decisions, Kanban tasks, and source-cited AI search organized inside isolated workspaces.
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {[
              {
                icon: Sparkles,
                title: 'Evidence-grounded AI summaries',
                text: 'Missing owners and due dates stay marked as Not specified.',
              },
              {
                icon: CheckCircle2,
                title: 'Human review before Kanban publishing',
                text: 'Approve AI-extracted action items before notifying teammates.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="p-3.5 rounded-xl border border-white/10 bg-white/5 flex items-start gap-3"
                >
                  <Icon size={17} className="text-blue-300 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <strong className="block font-semibold text-white">{item.title}</strong>
                    <span className="text-slate-400">{item.text}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck size={15} className="text-emerald-400 shrink-0" />
          <span>Role-based workspace isolation · JWT authentication</span>
        </div>
      </HoverGrid>

      {/* Right Auth Form Panel with Bold Hover-Only Architectural Grid */}
      <HoverGrid
        as="section"
        className="lg:col-span-7 flex flex-col justify-center items-center p-6 sm:p-12 bg-slate-50/60"
      >
        <div className="w-full max-w-md">
          <div className="flex items-center justify-between mb-6 lg:hidden">
            <Link to="/landing" className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                <AudioLines size={18} />
              </span>
              <span className="font-headline text-lg font-extrabold text-slate-900">MeetMind 2.0</span>
            </Link>
            <Link to="/landing" className="text-xs font-medium text-slate-500 hover:text-slate-800">
              Back home
            </Link>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/5 p-7 sm:p-8">
            {isAuthMode ? (
              <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/70 mb-6">
                <button
                  type="button"
                  onClick={() => switchView('login')}
                  className={`py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    view === 'login' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => switchView('register')}
                  className={`py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    view === 'register' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Create account
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => switchView('login')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 mb-5 cursor-pointer"
              >
                <ArrowLeft size={14} /> Back to Sign in
              </button>
            )}

            <div className="mb-5">
              <h2 className="font-headline text-2xl font-extrabold text-slate-950">
                {view === 'register' && 'Create your workspace account'}
                {view === 'login' && 'Sign in to MeetMind'}
                {view === 'forgot' && 'Forgot your password?'}
                {view === 'reset' && 'Set a new password'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {view === 'register' && 'A personal workspace is provisioned automatically on sign up.'}
                {view === 'login' && 'Enter your work email and password to continue.'}
                {view === 'forgot' && 'Enter your account email and we will send a password reset token.'}
                {view === 'reset' && 'Paste the reset token from your email and choose a new password.'}
              </p>
            </div>

            {hasInviteRedirect && isAuthMode && (
              <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-blue-900">
                <MailCheck size={16} className="text-blue-600 shrink-0 mt-0.5" />
                <span>
                  Workspace invite detected. Sign in or create an account with the invited email address to join automatically.
                </span>
              </div>
            )}

            {notice && (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-emerald-900">
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            <ErrorState error={error} />

            {isAuthMode && (
              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {view === 'register' && (
                  <FormField label="Full name">
                    <input
                      name="name"
                      autoComplete="name"
                      placeholder="e.g. Jordan Lee"
                      required
                      minLength={2}
                      className={inputClassName}
                    />
                  </FormField>
                )}

                <FormField label="Work email">
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    required
                    className={inputClassName}
                  />
                </FormField>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Password</label>
                    {view === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchView('forgot')}
                        className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={passwordDraft}
                      onChange={(e) => setPasswordDraft(e.target.value)}
                      autoComplete={view === 'register' ? 'new-password' : 'current-password'}
                      placeholder="At least 8 characters"
                      required
                      minLength={8}
                      className={`${inputClassName} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  {view === 'register' && <PasswordStrength password={passwordDraft} />}
                </div>

                <Button type="submit" size="lg" loading={busy} className="w-full bg-blue-600 hover:bg-blue-700">
                  {view === 'register' ? 'Create account' : 'Sign in'}
                  <ArrowRight size={16} />
                </Button>
              </form>
            )}

            {view === 'forgot' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <FormField label="Account email">
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    required
                    className={inputClassName}
                  />
                </FormField>
                <Button type="submit" size="lg" loading={busy} className="w-full bg-blue-600 hover:bg-blue-700">
                  Send reset instructions <ArrowRight size={16} />
                </Button>
                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => switchView('reset')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    <KeyRound size={13} /> Already have a reset token? Enter it
                  </button>
                </div>
              </form>
            )}

            {view === 'reset' && (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                <FormField label="Reset token">
                  <input
                    name="token"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token or reset URL"
                    required
                    minLength={12}
                    className={inputClassName}
                  />
                </FormField>

                <FormField label="New password">
                  <div className="relative">
                    <input
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={passwordDraft}
                      onChange={(e) => setPasswordDraft(e.target.value)}
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      required
                      minLength={8}
                      className={`${inputClassName} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <PasswordStrength password={passwordDraft} />
                </FormField>

                <FormField label="Confirm new password">
                  <input
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Repeat new password"
                    required
                    minLength={8}
                    className={inputClassName}
                  />
                </FormField>

                <Button type="submit" size="lg" loading={busy} className="w-full bg-blue-600 hover:bg-blue-700">
                  Update password <ArrowRight size={16} />
                </Button>
              </form>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <Link to="/landing" className="hover:text-slate-800 font-medium">
                &larr; Back to landing page
              </Link>
              <span>Protected by JWT &amp; RBAC</span>
            </div>
          </div>
        </div>
      </HoverGrid>
    </main>
  );
}
