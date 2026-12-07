import React, { useState } from 'react';
import { AlertCircle, Eye, EyeOff, LogIn, Server } from 'lucide-react';
import { getApiBaseUrl, login, setApiBaseUrl } from '../api';

interface LoginScreenProps {
  /** Shown above the form, e.g. after an automatic sign-out. */
  notice?: string | null;
}

/** Admin sign-in. The session itself is stored by api.ts; App reacts via onSessionChange. */
export const LoginScreen: React.FC<LoginScreenProps> = ({ notice }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showServer, setShowServer] = useState(false);
  const [serverUrl, setServerUrl] = useState(getApiBaseUrl());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setSubmitting(true);
    try {
      setApiBaseUrl(serverUrl);
      await login(username.trim(), password);
      // App switches to the dashboard through onSessionChange.
    } catch (err: any) {
      const msg = String(err?.message || '');
      setError(
        err instanceof TypeError || /failed to fetch|network/i.test(msg)
          ? 'Cannot reach the LendFlow server. Check your connection or the server URL.'
          : msg || 'Sign-in failed. Please try again.'
      );
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-4 bg-slate-50 text-slate-900">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-14 h-14 rounded-2xl bg-black text-[#FFBB00] ring-2 ring-inset ring-[#FFBB00] flex items-center justify-center font-bold text-2xl shadow-sm">
            ₹
          </div>
          <h1 className="mt-4 text-2xl font-bold text-black">LendFlow</h1>
          <p className="mt-1 text-sm text-slate-600">Sign in to manage your loan portfolio</p>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4"
          aria-describedby={error ? 'login-error' : undefined}
        >
          {notice && !error && (
            <p className="rounded-lg bg-[#003F88]/5 border border-[#003F88]/20 px-3 py-2 text-sm text-[#003F88]">{notice}</p>
          )}
          {error && (
            <div
              id="login-error"
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="login-username" className="lf-label">Username</label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="lf-input"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="lf-label">Password</label>
            <div className="relative">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="lf-input pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-[#003F88] focus-visible:outline-none focus-visible:text-[#003F88]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#FFBB00] py-2.5 text-black font-semibold text-sm shadow-sm flex items-center justify-center gap-2 transition hover:brightness-95 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003F88] focus-visible:ring-offset-2"
          >
            <LogIn className="w-4 h-4" aria-hidden />
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowServer((v) => !v)}
              aria-expanded={showServer}
              aria-controls="login-server"
              className="text-xs font-medium text-[#003F88] hover:underline inline-flex items-center gap-1"
            >
              <Server className="w-3.5 h-3.5" aria-hidden /> Server settings
            </button>
            {showServer && (
              <div id="login-server" className="mt-2">
                <label htmlFor="login-server-url" className="lf-label">Server URL (Android app / remote server)</label>
                <input
                  id="login-server-url"
                  type="url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="Default (same origin /api)"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="lf-input"
                />
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
