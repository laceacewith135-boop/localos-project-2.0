import { ArrowRight, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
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
          body: JSON.stringify({ email, password }),
        });
        if (res.token) {
          setLocalSessionToken(res.token);
        }
        await onAuthenticated();
      } else if (mode === 'register') {
        const res = await apiRequest<AuthSuccessPayload>('/api/auth/register', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ fullName, agencyName, email, password }),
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
            body: JSON.stringify({ email }),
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
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      {/* Left Architectural Brand Panel */}
      <div className="lg:col-span-5 bg-[#0B1324] text-slate-100 p-8 lg:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold text-sm">
              LG
            </div>
            <span className="text-lg font-semibold tracking-tight text-white">
              LocalGrowth OS
            </span>
          </div>

          <div className="mt-12 max-w-md">
            <p className="text-xs font-medium text-blue-400 tracking-wide">
              Self-Hosted Agency Operating System
            </p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
              Run your local service marketing agency from one workspace.
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              Built for agencies serving US roofing, plumbing, HVAC, electrical, and dental
              businesses. Operate locally or deploy to the cloud with full multi-tenant isolation.
            </p>
          </div>

          <div className="mt-10 space-y-6 max-w-md border-t border-slate-800 pt-8">
            <div>
              <h2 className="text-sm font-semibold text-white">
                01. Multi-Tenant Workspace Isolation
              </h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Every contact, deal, invoice, and integration check is scoped server-side by
                organization membership and role permissions.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                02. Free-First Local Infrastructure
              </h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                PostgreSQL persistence, scrypt password security, and honest integration states with
                zero fake delivery claims or hidden cloud fees.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                03. Built for Local Service Retainers
              </h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Structured from day one for Google Business Profile audits, reputation tracking,
                pipeline conversion, and recurring client billing.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-slate-800/80 flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
          <span>Encrypted session tokens · Role-based access control · PostgreSQL backed</span>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
          <div className="mb-6">
            <h2 className="text-2xl font-bold text-slate-900">
              {mode === 'login' && 'Sign in to your agency'}
              {mode === 'register' && 'Create agency workspace'}
              {mode === 'forgot' && 'Reset your password'}
              {mode === 'reset' && 'Set a new password'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              {mode === 'login' && 'Access your CRM, pipeline, and agency operations.'}
              {mode === 'register' &&
                'Set up your agency owner account and isolated organization database.'}
              {mode === 'forgot' &&
                'Enter your account email to generate a time-limited reset token.'}
              {mode === 'reset' && 'Apply your reset token and choose a new password.'}
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
            >
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {statusMessage}
            </div>
          )}

          {devPreviewToken && mode === 'reset' && (
            <div className="mb-5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <p className="font-semibold">Local Development Reset Token</p>
              <p className="mt-1 break-all font-mono text-[11px]">{devPreviewToken}</p>
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <>
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-50"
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

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-xs text-slate-400">or use agency email</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jordan Taylor"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Agency Name
                  </label>
                  <input
                    type="text"
                    required
                    value={agencyName}
                    onChange={(e) => setAgencyName(e.target.value)}
                    placeholder="Summit Local Digital"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@agency.com"
                    className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700">Password</label>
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
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                    className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Reset Token
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste reset token"
                      className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              <span>
                {loading
                  ? 'Processing...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Workspace'
                      : mode === 'forgot'
                        ? 'Generate Reset Token'
                        : 'Update Password'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            {mode === 'login' ? (
              <>
                <span>New to LocalGrowth OS?</span>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setStatusMessage(null);
                    setMode('register');
                  }}
                  className="font-semibold text-blue-600 hover:text-blue-700"
                >
                  Create agency workspace
                </button>
              </>
            ) : (
              <>
                <span>Already have an account?</span>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setStatusMessage(null);
                    setMode('login');
                  }}
                  className="font-semibold text-blue-600 hover:text-blue-700"
                >
                  Back to sign in
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
