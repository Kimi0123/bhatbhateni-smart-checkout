import { useEffect, useRef, useState } from 'react';
import { listStockMovements, mapInventoryApiError } from '../lib/inventoryApi.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { EmptyState, LoadingState } from '../components/ui/StatePanel.jsx';
import { Table } from '../components/ui/Table.jsx';

function formatLocalDateTime(rawTimestamp) {
  if (!rawTimestamp) {
    return '—';
  }
  const date = new Date(rawTimestamp);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString();
}

export function MovementsPanel({ item, apiFetch, onClose }) {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, total_pages: 0 });
  const [loadState, setLoadState] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const headingRef = useRef(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    requestSeqRef.current += 1;
    const mySeq = requestSeqRef.current;
    const controller = new AbortController();

    void listStockMovements(
      apiFetch,
      item.product_id,
      { page, limit: 20 },
      { signal: controller.signal }
    )
      .then((data) => {
        if (mySeq !== requestSeqRef.current || controller.signal.aborted) {
          return;
        }
        setItems(data?.items || []);
        setPagination(data?.pagination || { page: 1, limit: 20, total: 0, total_pages: 0 });
        setLoadState('ready');
      })
      .catch((error) => {
        if (mySeq !== requestSeqRef.current || controller.signal.aborted) {
          return;
        }
        const mapped = mapInventoryApiError(error, { action: 'load' });
        setLoadError(mapped.formError || 'Unable to load movement history.');
        setLoadState('error');
      });

    return () => {
      controller.abort();
    };
  }, [apiFetch, item.product_id, page, reloadTick]);

  const columns = [
    {
      key: 'created_at',
      header: 'When',
      render: (row) => (
        <span className="tabular-nums text-xs text-ink">{formatLocalDateTime(row.created_at)}</span>
      )
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (row) => <span className="font-semibold text-ink capitalize">{row.reason}</span>
    },
    {
      key: 'change',
      header: 'Change',
      numeric: true,
      render: (row) => (
        <span className="tabular-nums font-bold text-ink">
          {row.change > 0 ? `+${row.change}` : String(row.change)}
        </span>
      )
    },
    {
      key: 'quantity_after',
      header: 'Quantity after',
      numeric: true,
      render: (row) => (
        <span className="tabular-nums inline-flex items-center gap-2 font-bold text-ink">
          <span>{row.quantity_after}</span>
          {row.quantity_after < 0 ? (
            <span className="rounded border border-error bg-error-surface px-1.5 py-0.5 text-[11px] font-semibold text-error">
              Below zero
            </span>
          ) : null}
        </span>
      )
    },
    {
      key: 'note',
      header: 'Note',
      render: (row) => row.note || '—'
    },
    {
      key: 'actor',
      header: 'By',
      render: (row) => (row.actor ? `${row.actor.name} (${row.actor.role})` : '—')
    }
  ];

  return (
    <section
      aria-label={`Movement history for ${item.product?.name}`}
      className="rounded-md border border-border bg-panel p-6 shadow-2xs"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-bold text-ink focus:outline-none"
          >
            Movement history: {item.product?.name}
          </h2>
          <p className="tabular-nums text-xs text-ink-muted">SKU {item.product?.sku}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      {loadState === 'loading' ? <LoadingState message="Loading stock movements..." /> : null}

      {loadState === 'error' ? (
        <div className="space-y-3">
          <Alert variant="error">{loadError}</Alert>
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setLoadState('loading');
                setLoadError('');
                setReloadTick((t) => t + 1);
              }}
            >
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {loadState === 'ready' && items.length === 0 ? (
        <EmptyState
          title="No stock movements yet"
          description="Movements will appear here after adjustments or completed sales."
        />
      ) : null}

      {loadState === 'ready' && items.length > 0 ? (
        <div className="space-y-4">
          <Table
            caption={`Stock movement history for ${item.product?.name}`}
            stackedOnMobile
            columns={columns}
            rows={items}
            getRowKey={(row) => row.id}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface/60 px-4 py-3 text-sm">
            <p className="tabular-nums text-ink-muted">
              Page {pagination.page} of {Math.max(pagination.total_pages, 1)} ({pagination.total}{' '}
              total)
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={pagination.page <= 1}
                onClick={() => {
                  setLoadState('loading');
                  setLoadError('');
                  setPage((prev) => Math.max(1, prev - 1));
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={pagination.page >= pagination.total_pages}
                onClick={() => {
                  setLoadState('loading');
                  setLoadError('');
                  setPage((prev) => prev + 1);
                }}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
