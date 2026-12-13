import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { isAllowedAdminRole } from '../lib/authSession.js';

export function LoginPage() {
  const { status, user, notice, login, clearNotice } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (status === 'authenticated' && user && isAllowedAdminRole(user.role)) {
    const targetPath = location.state?.from?.pathname;
    const safeTarget =
      typeof targetPath === 'string' && targetPath.startsWith('/') && targetPath !== '/login'
        ? targetPath
        : '/';
    return <Navigate to={safeTarget} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage('');
    clearNotice();
    setIsSubmitting(true);

    try {
      await login({
        email: email.trim(),
        password
      });
    } catch (error) {
      setErrorMessage(error?.message || 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const activeAlert = errorMessage
    ? { type: 'error', message: errorMessage }
    : notice?.message
      ? notice
      : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-8 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl sm:p-8">
        <p className="text-xs font-semibold tracking-wider text-emerald-400 uppercase">
          Bhatbhateni Smart Checkout
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">
          Admin &amp; Staff Sign In
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Sign in with your store staff or administrator credentials.
        </p>

        {status === 'loading' ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3 text-sm text-slate-300"
          >
            Checking existing session...
          </div>
        ) : null}

        {activeAlert ? (
          <div
            role="alert"
            className={`mt-5 rounded-lg border px-4 py-3 text-sm ${
              activeAlert.type === 'info'
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                : activeAlert.type === 'warning'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {activeAlert.message}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-200">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              placeholder="admin@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-200">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              placeholder="Enter your password"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting || status === 'loading'}
            className="mt-2 w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  );
}
