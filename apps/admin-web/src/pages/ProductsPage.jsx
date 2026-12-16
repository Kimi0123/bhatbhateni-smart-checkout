import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import {
  listAllCategories,
  listProducts,
  mapCatalogueApiError,
  updateProduct
} from '../lib/catalogueApi.js';
import { formatPaisaAsRupees } from '../lib/price.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { PageHeader } from '../components/ui/PageHeader.jsx';
import { SelectField } from '../components/ui/SelectField.jsx';
import { ShelfLabel } from '../components/ui/ShelfLabel.jsx';
import { EmptyState, LoadingState } from '../components/ui/StatePanel.jsx';
import { Table } from '../components/ui/Table.jsx';
import { TextField } from '../components/ui/TextField.jsx';
import { ProductForm } from './ProductForm.jsx';

const SEARCH_DEBOUNCE_MS = 250;

function getProductStatusBadge(product) {
  if (!product.is_active) {
    return (
      <span className="inline-flex rounded border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-ink-muted">
        Inactive
      </span>
    );
  }

  if (product.category && !product.category.is_active) {
    return (
      <span className="inline-flex rounded border border-l-4 border-border border-l-label-yellow bg-panel px-2 py-0.5 text-xs font-semibold text-ink">
        Hidden: category inactive
      </span>
    );
  }

  return (
    <span className="inline-flex rounded border border-pine/30 bg-pine-tint px-2 py-0.5 text-xs font-semibold text-pine">
      Active
    </span>
  );
}

export function ProductsPage() {
  const { user, apiFetch } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [viewMode, setViewMode] = useState({ type: 'list', product: null });
  const [searchInput, setSearchInput] = useState('');
  const [queryState, setQueryState] = useState({
    page: 1,
    search: '',
    categoryId: '',
    includeInactive: false
  });

  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, total_pages: 0 });
  const [listState, setListState] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [listError, setListError] = useState('');

  const [successMessage, setSuccessMessage] = useState('');
  const [actionAlert, setActionAlert] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivateError, setDeactivateError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const requestSeqRef = useRef(0);
  const debounceTimerRef = useRef(null);
  const actionLockRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void listAllCategories(apiFetch, { includeInactive: isAdmin }, { signal: controller.signal })
      .then((loaded) => {
        if (!controller.signal.aborted) {
          setCategories(loaded);
        }
      })
      .catch(() => {
        // Categories dropdown falls back cleanly; product list reports API errors visibly.
      });

    return () => {
      controller.abort();
    };
  }, [apiFetch, isAdmin]);

  const fetchProductsList = useCallback(
    (params) => {
      requestSeqRef.current += 1;
      const mySeq = requestSeqRef.current;
      const controller = new AbortController();

      void listProducts(
        apiFetch,
        {
          page: params.page,
          limit: 20,
          search: params.search,
          categoryId: params.categoryId,
          includeInactive: isAdmin ? params.includeInactive : false
        },
        { signal: controller.signal }
      )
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
          setListError(error?.message || 'Unable to load products.');
          setListState('error');
        });

      return () => {
        controller.abort();
      };
    },
    [apiFetch, isAdmin]
  );

  useEffect(() => {
    if (viewMode.type !== 'list') {
      return undefined;
    }
    return fetchProductsList(queryState);
  }, [fetchProductsList, queryState, viewMode.type, reloadTick]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  function handleSearchChange(value) {
    setSearchInput(value);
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

  function handleClearFilters() {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    setSearchInput('');
    setListState('loading');
    setListError('');
    setQueryState((prev) => ({
      ...prev,
      page: 1,
      search: '',
      categoryId: ''
    }));
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget || actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setActionBusy(true);
    setDeactivateError('');
    setActionAlert(null);

    try {
      await updateProduct(apiFetch, deactivateTarget.id, { is_active: false });
      setDeactivateTarget(null);
      setSuccessMessage('Product deactivated.');
      setReloadTick((t) => t + 1);
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      setDeactivateError(mapped.formError || 'Unable to deactivate product.');
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }

  async function handleReactivate(product) {
    if (actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setActionBusy(true);
    setActionAlert(null);
    setSuccessMessage('');

    try {
      await updateProduct(apiFetch, product.id, { is_active: true });
      setSuccessMessage('Product reactivated.');
      setReloadTick((t) => t + 1);
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      setActionAlert({
        variant: mapped.isNetworkError ? 'warning' : 'error',
        message: mapped.formError || 'Unable to reactivate product.'
      });
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }

  const filterCategories = queryState.includeInactive
    ? categories
    : categories.filter((category) => category.is_active);

  const hasActiveFilters = Boolean(queryState.search || queryState.categoryId);

  const columns = [
    {
      key: 'name',
      header: 'Product',
      render: (row) => (
        <div>
          <p className="font-semibold text-ink">{row.name}</p>
          <p className="tabular-nums text-xs text-ink-muted">{row.sku}</p>
        </div>
      )
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => row.category?.name || '—'
    },
    {
      key: 'price_paisa',
      header: 'Price',
      render: (row) => (
        <ShelfLabel label="Price" unit="Rs" value={formatPaisaAsRupees(row.price_paisa)} />
      )
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => getProductStatusBadge(row)
    }
  ];

  if (isAdmin) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={actionBusy}
            onClick={() => {
              setSuccessMessage('');
              setActionAlert(null);
              setViewMode({ type: 'edit', product: row });
            }}
          >
            Edit
          </Button>
          {row.is_active ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              onClick={() => {
                setSuccessMessage('');
                setDeactivateError('');
                setDeactivateTarget(row);
              }}
            >
              Deactivate
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              onClick={() => {
                void handleReactivate(row);
              }}
            >
              Reactivate
            </Button>
          )}
        </div>
      )
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Products"
        actions={
          isAdmin && viewMode.type === 'list' ? (
            <Button
              variant="primary"
              onClick={() => {
                setSuccessMessage('');
                setActionAlert(null);
                setViewMode({ type: 'create', product: null });
              }}
            >
              New product
            </Button>
          ) : null
        }
      />

      {successMessage ? <Alert variant="success">{successMessage}</Alert> : null}

      {actionAlert ? <Alert variant={actionAlert.variant}>{actionAlert.message}</Alert> : null}

      {viewMode.type === 'create' || viewMode.type === 'edit' ? (
        <ProductForm
          mode={viewMode.type}
          product={viewMode.product}
          categories={categories}
          apiFetch={apiFetch}
          onSaved={(_saved, saveMode) => {
            setViewMode({ type: 'list', product: null });
            setSuccessMessage(saveMode === 'edit' ? 'Product updated.' : 'Product created.');
            setReloadTick((t) => t + 1);
          }}
          onCancel={() => {
            setViewMode({ type: 'list', product: null });
          }}
        />
      ) : (
        <>
          <section
            aria-label="Product filters"
            className="rounded-md border border-border bg-panel p-4 shadow-2xs"
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_240px_auto] lg:items-end">
              <TextField
                id="products-search"
                type="search"
                label="Search products"
                value={searchInput}
                onChange={(event) => handleSearchChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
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
                placeholder="Search by product name"
              />

              <SelectField
                id="products-category-filter"
                label="Category"
                value={queryState.categoryId}
                onChange={(event) => {
                  const nextCategoryId = event.target.value;
                  setListState('loading');
                  setListError('');
                  setQueryState((prev) => ({
                    ...prev,
                    page: 1,
                    categoryId: nextCategoryId
                  }));
                }}
              >
                <option value="">All categories</option>
                {filterCategories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.is_active ? category.name : `${category.name} (inactive)`}
                  </option>
                ))}
              </SelectField>

              {isAdmin ? (
                <label className="flex items-center gap-2 py-2 text-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={queryState.includeInactive}
                    onChange={(event) => {
                      const nextChecked = event.target.checked;
                      setListState('loading');
                      setListError('');
                      setQueryState((prev) => ({
                        ...prev,
                        page: 1,
                        includeInactive: nextChecked
                      }));
                    }}
                    className="h-4 w-4 rounded border-input-border accent-pine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
                  />
                  <span>Show inactive</span>
                </label>
              ) : null}
            </div>
          </section>

          {listState === 'loading' ? <LoadingState message="Loading products..." /> : null}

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
            hasActiveFilters ? (
              <EmptyState
                title="No matching products"
                description="No products match your current search or category filter."
                action={
                  <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="No products yet"
                description="No products have been added to the catalogue yet."
                action={
                  isAdmin ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setSuccessMessage('');
                        setViewMode({ type: 'create', product: null });
                      }}
                    >
                      New product
                    </Button>
                  ) : null
                }
              />
            )
          ) : null}

          {listState === 'ready' && items.length > 0 ? (
            <>
              <Table
                caption="Product catalogue"
                stackedOnMobile
                columns={columns}
                rows={items}
                getRowKey={(row) => row.id}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-panel px-4 py-3 text-sm">
                <p className="tabular-nums text-ink-muted">
                  Page {pagination.page} of {Math.max(pagination.total_pages, 1)} (
                  {pagination.total} total)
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
        </>
      )}

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title="Deactivate product?"
        description={
          deactivateTarget
            ? `Deactivating "${deactivateTarget.name}" hides the item from shoppers. You can reactivate it later.`
            : ''
        }
        confirmLabel="Deactivate"
        cancelLabel="Cancel"
        confirmVariant="danger"
        busy={actionBusy}
        error={deactivateError}
        onConfirm={() => {
          void handleConfirmDeactivate();
        }}
        onCancel={() => {
          setDeactivateTarget(null);
          setDeactivateError('');
        }}
      />
    </div>
  );
}
