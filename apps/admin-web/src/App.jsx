import { useCallback, useEffect, useState } from 'react';

const rawApiBaseUrl = import.meta.env.VITE_API_BASE_URL || '';
const apiBaseUrl = rawApiBaseUrl.replace(/\/+$/, '');

async function fetchHealthStatus(baseUrl) {
  if (!baseUrl) {
    return {
      status: 'error',
      payload: null,
      errorMessage: 'VITE_API_BASE_URL is not configured.'
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/health`);
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        status: 'error',
        payload: data,
        errorMessage: data?.error?.message || `API returned HTTP ${response.status}`
      };
    }

    return {
      status: 'connected',
      payload: data,
      errorMessage: ''
    };
  } catch {
    return {
      status: 'error',
      payload: null,
      errorMessage: 'Unable to reach API health endpoint.'
    };
  }
}

export default function App() {
  const [state, setState] = useState({
    status: 'loading',
    payload: null,
    errorMessage: ''
  });

  useEffect(() => {
    let active = true;

    fetchHealthStatus(apiBaseUrl).then((result) => {
      if (active) {
        setState(result);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  const handleRecheck = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', errorMessage: '' }));
    const result = await fetchHealthStatus(apiBaseUrl);
    setState(result);
  }, []);

  const badgeClasses =
    state.status === 'connected'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : state.status === 'loading'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
        : 'bg-rose-500/15 text-rose-300 border-rose-500/40';

  const statusLabel =
    state.status === 'connected'
      ? 'Connected'
      : state.status === 'loading'
        ? 'Checking...'
        : 'Unavailable';

  return (
    <main className="min-h-screen px-4 py-10 sm:px-6 lg:px-8 flex items-center justify-center">
      <section className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900/90 p-6 sm:p-8 shadow-xl">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-400">
              Sprint 0 Foundation
            </p>
            <h1 className="mt-1 text-xl sm:text-2xl font-bold text-white">
              Bhatbhateni Smart Self-Checkout Admin
            </h1>
          </div>
          <span
            className={`inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-medium ${badgeClasses}`}
          >
            {statusLabel}
          </span>
        </div>

        <p className="mt-3 text-sm text-slate-400">
          Academic prototype console. IoT basket validation and payment providers will be simulated
          or sandboxed in later sprints.
        </p>

        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <span className="text-slate-400">Health Endpoint</span>
            <code className="text-xs text-slate-200 break-all">
              {apiBaseUrl ? `${apiBaseUrl}/api/v1/health` : 'Not configured'}
            </code>
          </div>

          {state.status === 'loading' && (
            <p className="mt-3 text-amber-300">Checking API and database connectivity...</p>
          )}

          {state.status === 'connected' && state.payload && (
            <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-slate-500">API Status</dt>
                <dd className="font-medium text-emerald-300">{state.payload.status}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Database</dt>
                <dd className="font-medium text-emerald-300">{state.payload.database}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-slate-500">Checked At</dt>
                <dd className="font-mono text-xs text-slate-300">{state.payload.timestamp}</dd>
              </div>
            </dl>
          )}

          {state.status === 'error' && (
            <div className="mt-3 space-y-1 text-rose-300">
              <p className="font-medium">{state.errorMessage}</p>
              {state.payload?.database && (
                <p className="text-xs text-rose-400">Database: {state.payload.database}</p>
              )}
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={handleRecheck}
            disabled={state.status === 'loading'}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {state.status === 'loading' ? 'Checking...' : 'Re-check Health'}
          </button>
        </div>
      </section>
    </main>
  );
}
