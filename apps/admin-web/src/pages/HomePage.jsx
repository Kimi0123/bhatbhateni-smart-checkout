import { useEffect, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import { normalizeApiBaseUrl } from '../lib/authSession.js';

const BADGE_CLASSES = {
  loading: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  connected: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  error: 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
};

const BADGE_LABELS = {
  loading: 'Checking API...',
  connected: 'API Connected',
  error: 'API Unavailable'
};

async function loadHealthStatus(apiFetch) {
  try {
    const response = await apiFetch('/api/v1/health', { method: 'GET' });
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
  } catch (error) {
    return {
      status: 'error',
      payload: null,
      errorMessage: error?.message || 'Unable to reach API health endpoint.'
    };
  }
}

export function HomePage() {
  const { user, apiFetch } = useAuth();
  const [health, setHealth] = useState({
    status: 'loading',
    payload: null,
    errorMessage: ''
  });

  useEffect(() => {
    let active = true;
    void loadHealthStatus(apiFetch).then((result) => {
      if (active) {
        setHealth(result);
      }
    });
    return () => {
      active = false;
    };
  }, [apiFetch]);

  function handleRefresh() {
    setHealth((prev) => ({
      ...prev,
      status: 'loading',
      errorMessage: ''
    }));
    void loadHealthStatus(apiFetch).then((result) => {
      setHealth(result);
    });
  }

  const configuredBaseUrl = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL) || 'Not set';

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <h1 className="text-xl font-bold text-white">Operations Overview</h1>
        <p className="mt-1 text-sm text-slate-300">
          Signed in as <span className="font-medium text-white">{user?.name}</span> ({user?.email})
          with role <span className="font-medium text-emerald-300">{user?.role}</span>.
        </p>
      </section>

      <section
        aria-label="API health status"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">API Health Check</h2>
            <p className="mt-1 text-xs text-slate-400">Base URL: {configuredBaseUrl}</p>
          </div>
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ${BADGE_CLASSES[health.status]}`}
          >
            {BADGE_LABELS[health.status]}
          </span>
        </div>

        <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm">
          {health.status === 'loading' ? (
            <p className="text-slate-300">Querying /api/v1/health...</p>
          ) : null}

          {health.status === 'connected' ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-slate-400 uppercase">Service</dt>
                <dd className="mt-1 font-medium text-slate-100">
                  {health.payload?.service || 'bhatbhateni-api'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 uppercase">Database</dt>
                <dd className="mt-1 font-medium text-emerald-300">
                  {health.payload?.database || 'connected'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 uppercase">Environment</dt>
                <dd className="mt-1 font-medium text-slate-100">
                  {health.payload?.environment || 'unknown'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 uppercase">Last Checked</dt>
                <dd className="mt-1 font-mono text-xs text-slate-300">
                  {health.payload?.timestamp || '—'}
                </dd>
              </div>
            </dl>
          ) : null}

          {health.status === 'error' ? (
            <div className="space-y-1 text-rose-300">
              <p className="font-medium">Health check failed</p>
              <p className="text-xs text-rose-200/80">{health.errorMessage}</p>
            </div>
          ) : null}
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={health.status === 'loading'}
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {health.status === 'loading' ? 'Checking...' : 'Refresh status'}
          </button>
        </div>
      </section>
    </div>
  );
}
