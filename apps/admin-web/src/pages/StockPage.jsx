import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import { useUnsavedChanges } from '../context/useUnsavedChanges.js';
import { listInventory, listLowStock, mapInventoryApiError } from '../lib/inventoryApi.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { PageHeader } from '../components/ui/PageHeader.jsx';
import { ShelfLabel } from '../components/ui/ShelfLabel.jsx';
import { EmptyState, LoadingState } from '../components/ui/StatePanel.jsx';
import { Table } from '../components/ui/Table.jsx';
import { TextField } from '../components/ui/TextField.jsx';
import { AdjustStockPanel } from './AdjustStockPanel.jsx';
import { MovementsPanel } from './MovementsPanel.jsx';
import { ReorderLevelPanel } from './ReorderLevelPanel.jsx';

const SEARCH_DEBOUNCE_MS = 250;

function getQuantityShelfMeta(row) {
  if (row.quantity < 0) {
    return { attention: true, statusText: 'BELOW ZERO' };
  }
  if (row.quantity === 0) {
    return { attention: true, statusText: 'OUT OF STOCK' };
  }
  if (row.quantity <= row.reorder_level) {
    return { attention: true, statusText: 'LOW STOCK' };
  }
  return { attention: false, statusText: 'IN STOCK' };
}

function getStockStatusBadges(row) {
  const badges = [];

  if (row.quantity < 0) {
    badges.push(
      <span
        key="below-zero"
        className="inline-flex rounded border border-error bg-error-surface px-2 py-0.5 text-xs font-semibold text-error"
      >
        Below zero
      </span>
    );
  } else if (row.quantity === 0) {
    badges.push(
      <span
        key="out-of-stock"
        className="inline-flex rounded border border-error bg-error-surface px-2 py-0.5 text-xs font-semibold text-error"
      >
        Out of stock
      </span>
    );
  }

  if (row.quantity <= row.reorder_level) {
    badges.push(
      <span
        key="low-stock"
        className="inline-flex rounded border border-l-4 border-border border-l-label-yellow bg-panel px-2 py-0.5 text-xs font-semibold text-ink"
      >
        Low stock
      </span>
    );
  } else {
    badges.push(
      <span
        key="in-stock"
        className="inline-flex rounded border border-pine/30 bg-pine-tint px-2 py-0.5 text-xs font-semibold text-pine"
      >
        In stock
      </span>
    );
  }

  return <div className="flex flex-wrap gap-1.5">{badges}</div>;
}

export function StockPage() {
  const { user, apiFetch } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { confirmNavigation } = useUnsavedChanges();

  const [viewMode, setViewMode] = useState('all'); // 'all' | 'low'
  const [searchInput, setSearchInput] = useState('');
  const [queryState, setQueryState] = useState({
    page: 1,
    search: '',
    mode: 'all'
  });

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, total_pages: 0 });
  const [listState, setListState] = useState('loading');
  const [listError, setListError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [activePanel, setActivePanel] = useState(null); // null | { type: 'adjust' | 'history' | 'reorder', item }
  const [notice, setNotice] = useState(null); // null | { variant: 'success' | 'info', message: string }

  const requestSeqRef = useRef(0);
  const debounceTimerRef = useRef(null);
  const returnFocusTargetRef = useRef(null);
  const returnFocusSelectorRef = useRef(null);
  const shouldRestoreFocusRef = useRef(false);

  const fetchStockList = useCallback(
    (params) => {
      requestSeqRef.current += 1;
      const mySeq = requestSeqRef.current;
      const controller = new AbortController();

      const request =
        params.mode === 'low'
          ? listLowStock(apiFetch, { page: params.page, limit: 20 }, { signal: controller.signal })
          : listInventory(
              apiFetch,
              { page: params.page, limit: 20, search: params.search },
              { signal: controller.signal }
            );

      void request
        .then((data) => {
          if (mySeq !== requestSeqRef.current || controller.signal.aborted) {
            return;
          }
          setItems(data?.items || []);
          setPagination(data?.pagination || { page: 1, limit: 20, total: 0, total_pages: 0 });
          setListState('ready');
        })
        .catch((error) => {
          if (mySeq !== requestSeqRef.current || controller.signal.aborted) {
            return;
          }
          const mapped = mapInventoryApiError(error, { action: 'load' });
          setListError(mapped.formError || 'Unable to load stock levels.');
          setListState('error');
        });

      return () => {
        controller.abort();
      };
    },
    [apiFetch]
  );

  useEffect(() => {
    return fetchStockList(queryState);
  }, [fetchStockList, queryState, reloadTick]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activePanel !== null || !shouldRestoreFocusRef.current) {
      return;
    }
    shouldRestoreFocusRef.current = false;

    const triggerEl = returnFocusTargetRef.current;
    if (triggerEl && triggerEl.isConnected && typeof triggerEl.focus === 'function') {
      triggerEl.focus();
      return;
    }

    if (returnFocusSelectorRef.current) {
      const fallbackEl = document.querySelector(returnFocusSelectorRef.current);
      if (fallbackEl && typeof fallbackEl.focus === 'function') {
        fallbackEl.focus();
      }
    }
  }, [activePanel]);

  function openPanel(type, item, event) {
    const triggerEl = event?.currentTarget || null;
    const selector = `[data-stock-action="${type}:${item.product_id}"]`;

    confirmNavigation(() => {
      returnFocusTargetRef.current = triggerEl;
      returnFocusSelectorRef.current = selector;
      setNotice(null);
      setActivePanel({ type, item });
    });
  }

  function closeActivePanel() {
    shouldRestoreFocusRef.current = true;
    setActivePanel(null);
  }

  function switchViewMode(nextMode) {
    if (nextMode === viewMode) {
      return;
    }
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    setViewMode(nextMode);
    setListState('loading');
    setListError('');
    setNotice(null);
    setQueryState({
      page: 1,
      search: nextMode === 'low' ? '' : searchInput.trim(),
      mode: nextMode
    });
  }

  function handleSearchChange(value) {
    setSearchInput(value);
    if (viewMode === 'low') {
      return;
    }
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      setListState('loading');
      setListError('');
      setQueryState((prev) => ({
        ...prev,
        page: 1,
        search: value.trim()
      }));
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleClearSearch() {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    setSearchInput('');
    setListState('loading');
    setListError('');
    setQueryState((prev) => ({
      ...prev,
      page: 1,
      search: ''
    }));
  }

  const columns = [
    {
      key: 'product',
      header: 'Product',
      render: (row) => (
        <div className="space-y-1">
          <p className="font-semibold text-ink">{row.product?.name || '—'}</p>
          <p className="tabular-nums text-xs text-ink-muted">{row.product?.sku || '—'}</p>
          {row.product?.is_active === false || row.product?.category?.is_active === false ? (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {row.product?.is_active === false ? (
                <span className="inline-flex rounded border border-border bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted">
                  Inactive
                </span>
              ) : null}
              {row.product?.category?.is_active === false ? (
                <span className="inline-flex rounded border border-l-4 border-border border-l-label-yellow bg-panel px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                  Category inactive
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      )
    },
    {
      key: 'quantity',
      header: 'Current stock',
      render: (row) => {
        const meta = getQuantityShelfMeta(row);
        return (
          <ShelfLabel
            label="Stock"
            value={String(row.quantity)}
            attention={meta.attention}
            statusText={meta.statusText}
          />
        );
      }
    },
    {
      key: 'reorder_level',
      header: 'Reorder level',
      render: (row) => <ShelfLabel label="Reorder at" value={String(row.reorder_level)} />
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => getStockStatusBadges(row)
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-stock-action={`history:${row.product_id}`}
            onClick={(event) => openPanel('history', row, event)}
          >
            History
          </Button>
          {isAdmin ? (
            <>
              <Button
                variant="primary"
                size="sm"
                data-stock-action={`adjust:${row.product_id}`}
                onClick={(event) => openPanel('adjust', row, event)}
              >
                Adjust stock
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-stock-action={`reorder:${row.product_id}`}
                onClick={(event) => openPanel('reorder', row, event)}
              >
                Reorder level
              </Button>
            </>
          ) : null}
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Stock" />

      {notice ? <Alert variant={notice.variant}>{notice.message}</Alert> : null}

      {activePanel?.type === 'adjust' ? (
        <AdjustStockPanel
          key={`adjust-${activePanel.item.product_id}`}
          item={activePanel.item}
          apiFetch={apiFetch}
          onQuantityUpdated={(latestInventory) => {
            setItems((prev) =>
              prev.map((row) =>
                row.product_id === latestInventory.product_id
                  ? { ...row, quantity: latestInventory.quantity }
                  : row
              )
            );
          }}
          onSuccess={(result, { replayed }) => {
            const targetId = activePanel.item.product_id;
            const productName = activePanel.item.product?.name || 'product';
            setItems((prev) =>
              prev.map((row) =>
                row.product_id === targetId ? { ...row, quantity: result.quantity_after } : row
              )
            );
            setNotice(
              replayed === true
                ? {
                    variant: 'info',
                    message: `This adjustment was already recorded for ${productName} (quantity: ${result.quantity_after}).`
                  }
                : {
                    variant: 'success',
                    message: `Stock updated for ${productName}. New quantity: ${result.quantity_after}.`
                  }
            );
            closeActivePanel();
          }}
          onClose={closeActivePanel}
        />
      ) : null}

      {activePanel?.type === 'history' ? (
        <MovementsPanel
          key={`history-${activePanel.item.product_id}`}
          item={activePanel.item}
          apiFetch={apiFetch}
          onClose={closeActivePanel}
        />
      ) : null}

      {activePanel?.type === 'reorder' ? (
        <ReorderLevelPanel
          key={`reorder-${activePanel.item.product_id}`}
          item={activePanel.item}
          apiFetch={apiFetch}
          onSaved={(updatedInventory) => {
            setItems((prev) =>
              prev.map((row) =>
                row.product_id === updatedInventory.product_id
                  ? { ...row, reorder_level: updatedInventory.reorder_level }
                  : row
              )
            );
            setNotice({
              variant: 'success',
              message: `Reorder level updated for ${activePanel.item.product?.name} to ${updatedInventory.reorder_level}.`
            });
            closeActivePanel();
          }}
          onClose={closeActivePanel}
        />
      ) : null}

      <section
        aria-label="Stock filters"
        className="rounded-md border border-border bg-panel p-4 shadow-2xs"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="w-full sm:max-w-sm">
            <TextField
              id="stock-search"
              type="search"
              label="Search stock"
              value={searchInput}
              disabled={viewMode === 'low'}
              hint={
                viewMode === 'low'
                  ? 'Search applies to All stock; Low stock lists all active items at or below reorder level.'
                  : undefined
              }
              onChange={(event) => handleSearchChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && viewMode === 'all') {
                  event.preventDefault();
                  if (debounceTimerRef.current) {
                    clearTimeout(debounceTimerRef.current);
                  }
                  setListState('loading');
                  setListError('');
                  setQueryState((prev) => ({
                    ...prev,
                    page: 1,
                    search: searchInput.trim()
                  }));
                }
              }}
              placeholder="Search by product name or SKU"
            />
          </div>

          <div role="group" aria-label="Stock view filter" className="flex flex-wrap gap-2">
            <Button
              variant={viewMode === 'all' ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={viewMode === 'all'}
              onClick={() => switchViewMode('all')}
            >
              All stock
            </Button>
            <Button
              variant={viewMode === 'low' ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={viewMode === 'low'}
              onClick={() => switchViewMode('low')}
            >
              Low stock only
            </Button>
          </div>
        </div>
      </section>

      {listState === 'loading' ? <LoadingState message="Loading stock levels..." /> : null}

      {listState === 'error' ? (
        <div className="space-y-3">
          <Alert variant="error">{listError}</Alert>
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setListState('loading');
                setListError('');
                setReloadTick((t) => t + 1);
              }}
            >
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {listState === 'ready' && items.length === 0 ? (
        viewMode === 'low' ? (
          <EmptyState
            title="No low-stock items"
            description="All active products are currently above their reorder levels."
          />
        ) : queryState.search ? (
          <EmptyState
            title="No matching stock records"
            description="No products match the current search term."
            action={
              <Button variant="secondary" size="sm" onClick={handleClearSearch}>
                Clear search
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="No stock records yet"
            description="Inventory records are created automatically when products are added."
          />
        )
      ) : null}

      {listState === 'ready' && items.length > 0 ? (
        <>
          <Table
            caption="Product inventory levels"
            stackedOnMobile
            columns={columns}
            rows={items}
            getRowKey={(row) => row.product_id}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-panel px-4 py-3 text-sm">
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
                  setListState('loading');
                  setListError('');
                  setQueryState((prev) => ({
                    ...prev,
                    page: Math.max(1, prev.page - 1)
                  }));
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={pagination.page >= pagination.total_pages}
                onClick={() => {
                  setListState('loading');
                  setListError('');
                  setQueryState((prev) => ({
                    ...prev,
                    page: prev.page + 1
                  }));
                }}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
