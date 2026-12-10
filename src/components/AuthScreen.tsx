import {
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, apiRequest, setLocalSessionToken } from '../lib/api';
import { signInWithGoogle } from '../lib/firebase';
import type { OrganizationSummary, UserProfile } from '../types/os';

interface AuthSuccessPayload {
  token?: string;
  user: UserProfile;
  activeOrganization: OrganizationSummary | null;
  activeRole: string;
  organizations: OrganizationSummary[];
}

interface AuthScreenProps {
  onAuthenticated: () => Promise<void>;
}

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [agencyName, setAgencyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [devPreviewToken, setDevPreviewToken] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleGoogleLogin() {
    setErrorMessage(null);
    setStatusMessage(null);
    setLoading(true);
    try {
      setLocalSessionToken(null);
      await signInWithGoogle();
      await onAuthenticated();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setLoading(true);

    try {
      if (mode === 'login') {
        const res = await apiRequest<AuthSuccessPayload>('/api/auth/login', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ email: email.trim(), password }),
        });
        if (res.token) {
          setLocalSessionToken(res.token);
        }
        await onAuthenticated();
      } else if (mode === 'register') {
        const res = await apiRequest<AuthSuccessPayload>('/api/auth/register', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({
            fullName: fullName.trim(),
            agencyName: agencyName.trim(),
            email: email.trim(),
            password,
          }),
        });
        if (res.token) {
          setLocalSessionToken(res.token);
        }
        await onAuthenticated();
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ message: string; localDevResetToken?: string }>(
          '/api/auth/forgot-password',
          {
            method: 'POST',
            skipAuth: true,
            body: JSON.stringify({ email: email.trim() }),
          },
        );
        setStatusMessage(res.message);
        if (res.localDevResetToken) {
          setDevPreviewToken(res.localDevResetToken);
          setResetToken(res.localDevResetToken);
          setMode('reset');
        }
      } else if (mode === 'reset') {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ token: resetToken, newPassword }),
        });
        setStatusMessage(res.message);
        setDevPreviewToken(null);
        setPassword('');
        setMode('login');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Request failed. Please verify your entries and try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F6F8FB]">
      <div className="lg:col-span-5 bg-[#0B1120] bg-arch-grid text-slate-100 p-8 lg:p-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/[0.08]">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold text-xs tracking-tight shadow-xs">
              LG
            </div>
            <div>
              <span className="text-base font-semibold tracking-tight text-white block leading-none">
                LocalGrowth OS
              </span>
              <span className="text-[11px] text-slate-400 mt-1 block">
                Agency &amp; Sub-Account Platform
              </span>
            </div>
          </div>

          <div className="mt-14 max-w-md">
            <p className="text-xs font-medium text-blue-400">Multi-Client Operating System</p>
            <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-white leading-[1.18]">
              Run your local service agency and client workspaces in one system.
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              Purpose-built for agencies serving roofing, plumbing, HVAC, electrical, and dental
              businesses. Manage pipelines, reviews, campaigns, and billing cleanly per client.
            </p>
          </div>

          <div className="mt-12 space-y-6 max-w-md border-t border-white/[0.08] pt-8">
            <div className="flex gap-3.5">
              <span className="font-mono text-xs text-blue-400 mt-0.5 tabular-nums">01</span>
              <div>
                <h2 className="text-sm font-semibold text-white">Isolated Client Sub-Accounts</h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Switch cleanly between Agency Mode and individual client workspaces with enforced
                  role and module permissions.
                </p>
              </div>
            </div>
            <div className="flex gap-3.5">
              <span className="font-mono text-xs text-blue-400 mt-0.5 tabular-nums">02</span>
              <div>
                <h2 className="text-sm font-semibold text-white">GBP, Reputation &amp; Pipeline</h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Connect Google Business Profile, Calendar, and Gmail to CRM leads, bookings, and
                  review queues.
                </p>
              </div>
            </div>
            <div className="flex gap-3.5">
              <span className="font-mono text-xs text-blue-400 mt-0.5 tabular-nums">03</span>
              <div>
                <h2 className="text-sm font-semibold text-white">Client Portal &amp; Billing</h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Scoped client portals, retainers, and metrics without clutter.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-white/[0.08] flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
          <span>Self-hosted · Local email auth · Optional Google</span>
        </div>
      </div>

      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-[440px] bg-white border border-slate-200/90 rounded-2xl p-8 shadow-[0_8px_30px_rgba(15,23,42,0.05)]">
          <div className="mb-6">
            <h2 className="text-[22px] font-bold text-slate-900 tracking-tight">
              {mode === 'login' && 'Sign in to your workspace'}
              {mode === 'register' && 'Create agency workspace'}
              {mode === 'forgot' && 'Reset your password'}
              {mode === 'reset' && 'Set a new password'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              {mode === 'login' && 'Use email/password (recommended for local installs).'}
              {mode === 'register' && 'Create an owner account and agency workspace.'}
              {mode === 'forgot' && 'Enter your account email to generate a reset token.'}
              {mode === 'reset' && 'Apply your reset token and choose a new password.'}
            </p>
          </div>

          {mode === 'login' && (
            <div className="mb-5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
              <p className="font-semibold text-slate-900">Local first-run tip</p>
              <p className="mt-1">
                Easiest path: click <span className="font-medium">Create workspace</span> below and
                register a new account.
              </p>
              <p className="mt-1">
                If the app already seeded an admin, email is{' '}
                <span className="font-mono">admin@localgrowth.os</span> and the password was printed
                in the server console (also in <span className="font-mono">.admin-credentials</span>
                ). Older installs may still use <span className="font-mono">Admin123!</span>.
              </p>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed"
            >
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="mb-5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
              {statusMessage}
            </div>
          )}

          {devPreviewToken && mode === 'reset' && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <p className="font-semibold">Development Reset Token</p>
              <p className="mt-1 break-all font-mono text-[11px]">{devPreviewToken}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-full-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="auth-full-name"
                    name="fullName"
                    type="text"
                    required
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jordan Taylor"
                    className="w-full h-10 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="auth-agency-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Agency Name
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    <input
                      id="auth-agency-name"
                      name="agencyName"
                      type="text"
                      required
                      autoComplete="organization"
                      value={agencyName}
                      onChange={(e) => setAgencyName(e.target.value)}
                      placeholder="Summit Local Digital"
                      className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@agency.com"
                    className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setStatusMessage(null);
                        setMode('forgot');
                      }}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    minLength={mode === 'register' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                    className="w-full h-10 pl-9 pr-10 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-2.5 p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label htmlFor="auth-reset-token" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Reset Token
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    <input
                      id="auth-reset-token"
                      name="resetToken"
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste reset token"
                      className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-slate-300 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="auth-new-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    New Password
                  </label>
                  <input
                    id="auth-new-password"
                    name="newPassword"
                    type="password"
                    required
                    autoComplete="new-password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-10 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 flex items-center justify-center gap-2 px-4 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              <span>
                {loading
                  ? 'Working...'
                  : mode === 'login'
                    ? 'Sign In with Email'
                    : mode === 'register'
                      ? 'Create Workspace'
                      : mode === 'forgot'
                        ? 'Send Reset Token'
                        : 'Update Password'}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {(mode === 'login' || mode === 'register') && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-xs text-slate-400">optional</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full h-10 flex items-center justify-center gap-2.5 px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
              <p className="mt-2 text-[11px] text-slate-400 text-center">
                Google requires this host in Firebase Authorized domains. Prefer email for local
                self-hosting.
              </p>
            </>
          )}

          <div className="mt-6 text-center text-xs text-slate-500">
            {mode === 'login' && (
              <button
                type="button"
                className="font-medium text-blue-600 hover:text-blue-700"
                onClick={() => {
                  setErrorMessage(null);
                  setStatusMessage(null);
                  setMode('register');
                }}
              >
                Create workspace
              </button>
            )}
            {mode === 'register' && (
              <button
                type="button"
                className="font-medium text-blue-600 hover:text-blue-700"
                onClick={() => {
                  setErrorMessage(null);
                  setStatusMessage(null);
                  setMode('login');
                }}
              >
                Already have an account? Sign in
              </button>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button
                type="button"
                className="font-medium text-blue-600 hover:text-blue-700"
                onClick={() => {
                  setErrorMessage(null);
                  setStatusMessage(null);
                  setMode('login');
                }}
              >
                Back to sign in
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
