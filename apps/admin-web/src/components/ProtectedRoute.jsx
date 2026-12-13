import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { isAllowedAdminRole } from '../lib/authSession.js';

export function ProtectedRoute() {
  const { status, user, notice, restoreSession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-800 bg-slate-900/70 px-6 py-5 text-sm text-slate-300"
        >
          Checking session...
        </div>
      </main>
    );
  }

  if (status === 'error') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
        <section
          role="alert"
          className="w-full max-w-md rounded-xl border border-rose-500/40 bg-slate-900/80 p-6 shadow-xl"
        >
          <h1 className="text-lg font-semibold text-white">Unable to verify session</h1>
          <p className="mt-2 text-sm text-rose-200">
            {notice?.message || 'Unable to reach the API server. Please try again.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void restoreSession({ force: true });
              }}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              Retry connection
            </button>
            <a
              href="/login"
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              Go to sign in
            </a>
          </div>
        </section>
      </main>
    );
  }

  if (status !== 'authenticated' || !user || !isAllowedAdminRole(user.role)) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}
