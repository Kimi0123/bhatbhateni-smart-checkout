import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { PageHeader } from '../components/ui/PageHeader.jsx';
import { LoadingState } from '../components/ui/StatePanel.jsx';

function formatLocalTimestamp(rawTimestamp, fallbackDate) {
  const parsed = rawTimestamp ? new Date(rawTimestamp) : fallbackDate;
  if (!parsed || Number.isNaN(parsed.getTime())) {
    return '—';
  }
  return parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

async function loadHealthStatus(apiFetch) {
  const checkedAt = new Date();
  try {
    const response = await apiFetch('/api/v1/health', { method: 'GET' });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        status: 'error',
        payload: data,
        checkedAt,
        errorMessage: data?.error?.message || `API returned HTTP ${response.status}`
      };
    }

    return {
      status: 'connected',
      payload: data,
      checkedAt,
      errorMessage: ''
    };
  } catch (error) {
    return {
      status: 'error',
      payload: null,
      checkedAt,
      errorMessage: error?.message || 'Unable to reach API health endpoint.'
    };
  }
}

export function HomePage() {
  const { apiFetch } = useAuth();
  const [health, setHealth] = useState({
    status: 'loading',
    payload: null,
    checkedAt: null,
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

  const databaseLabel =
    health.status === 'loading'
      ? 'Checking...'
      : health.status === 'connected'
        ? health.payload?.database === 'connected'
          ? 'Connected'
          : health.payload?.database || 'Connected'
        : 'Unavailable';

  const lastCheckedText =
    health.status === 'loading'
      ? '—'
      : formatLocalTimestamp(health.payload?.timestamp, health.checkedAt);

  return (
    <div className="space-y-6">
      <PageHeader title="Operations overview" />

      <section
        aria-label="System status"
        className="rounded-md border border-border bg-panel p-6 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-ink">System status</h2>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={health.status === 'loading'}
          >
            {health.status === 'loading' ? 'Checking...' : 'Refresh status'}
          </Button>
        </div>

        <div className="mt-5">
          {health.status === 'loading' ? (
            <LoadingState message="Checking API and database status..." />
          ) : (
            <dl className="grid gap-4 rounded-md border border-border bg-surface/60 p-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-semibold text-ink-muted">API</dt>
                <dd className="mt-1 text-sm font-bold text-ink">
                  {health.status === 'connected' ? 'Reachable' : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-ink-muted">Database</dt>
                <dd className="mt-1 text-sm font-bold text-ink">{databaseLabel}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-ink-muted">Last checked</dt>
                <dd className="tabular-nums mt-1 text-sm font-bold text-ink">{lastCheckedText}</dd>
              </div>
            </dl>
          )}
        </div>

        {health.status === 'error' ? (
          <div className="mt-4">
            <Alert variant="error">{health.errorMessage}</Alert>
          </div>
        ) : null}
      </section>

      <section aria-label="Back office sections" className="grid gap-4 sm:grid-cols-3">
        <Link
          to="/products"
          className="group rounded-md border border-border bg-panel p-5 transition hover:border-pine hover:bg-pine-tint/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
        >
          <span className="text-base font-bold text-pine group-hover:underline">Open Products</span>
          <p className="mt-1 text-sm text-ink-muted">View catalogue items, prices, and barcodes.</p>
        </Link>

        <Link
          to="/categories"
          className="group rounded-md border border-border bg-panel p-5 transition hover:border-pine hover:bg-pine-tint/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
        >
          <span className="text-base font-bold text-pine group-hover:underline">
            Open Categories
          </span>
          <p className="mt-1 text-sm text-ink-muted">Organize product groups and visibility.</p>
        </Link>

        <Link
          to="/stock"
          className="group rounded-md border border-border bg-panel p-5 transition hover:border-pine hover:bg-pine-tint/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
        >
          <span className="text-base font-bold text-pine group-hover:underline">Open Stock</span>
          <p className="mt-1 text-sm text-ink-muted">
            Inspect stock counts and recent adjustments.
          </p>
        </Link>
      </section>
    </div>
  );
}
