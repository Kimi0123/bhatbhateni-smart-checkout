import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import {
  createCategory,
  listCategories,
  mapCatalogueApiError,
  updateCategory
} from '../lib/catalogueApi.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { PageHeader } from '../components/ui/PageHeader.jsx';
import { EmptyState, LoadingState } from '../components/ui/StatePanel.jsx';
import { Table } from '../components/ui/Table.jsx';
import { TextField } from '../components/ui/TextField.jsx';

const SEARCH_DEBOUNCE_MS = 250;

export function CategoriesPage() {
  const { user, apiFetch } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [searchInput, setSearchInput] = useState('');
  const [queryState, setQueryState] = useState({
    page: 1,
    search: '',
    includeInactive: false
  });

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, total_pages: 0 });
  const [listState, setListState] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [listError, setListError] = useState('');

  const [formMode, setFormMode] = useState(null); // null | { type: 'create' } | { type: 'rename', category }
  const [nameInput, setNameInput] = useState('');
  const [nameError, setNameError] = useState('');
  const [formAlert, setFormAlert] = useState(null);
  const [formBusy, setFormBusy] = useState(false);

  const [successMessage, setSuccessMessage] = useState('');
  const [actionAlert, setActionAlert] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivateError, setDeactivateError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const requestSeqRef = useRef(0);
  const debounceTimerRef = useRef(null);
  const formLockRef = useRef(false);
  const actionLockRef = useRef(false);

  const fetchCategoriesList = useCallback(
    (params) => {
      requestSeqRef.current += 1;
      const mySeq = requestSeqRef.current;
      const controller = new AbortController();

      void listCategories(
        apiFetch,
        {
          page: params.page,
          limit: 20,
          search: params.search,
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
          setListError(error?.message || 'Unable to load categories.');
          setListState('error');
        });

      return () => {
        controller.abort();
      };
    },
    [apiFetch, isAdmin]
  );

  useEffect(() => {
    return fetchCategoriesList(queryState);
  }, [fetchCategoriesList, queryState, reloadTick]);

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
      search: ''
    }));
  }

  function openCreateForm() {
    setSuccessMessage('');
    setActionAlert(null);
    setNameInput('');
    setNameError('');
    setFormAlert(null);
    setFormMode({ type: 'create' });
  }

  function openRenameForm(category) {
    setSuccessMessage('');
    setActionAlert(null);
    setNameInput(category.name);
    setNameError('');
    setFormAlert(null);
    setFormMode({ type: 'rename', category });
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    if (!formMode || formLockRef.current) {
      return;
    }

    const trimmed = nameInput.trim();
    if (!trimmed) {
      setNameError('Category name is required');
      setFormAlert(null);
      return;
    }

    if (formMode.type === 'rename' && trimmed === formMode.category.name) {
      setFormAlert({ variant: 'info', message: 'No changes to save.' });
      setNameError('');
      return;
    }

    formLockRef.current = true;
    setFormBusy(true);
    setNameError('');
    setFormAlert(null);

    try {
      if (formMode.type === 'create') {
        await createCategory(apiFetch, { name: trimmed });
        setFormMode(null);
        setNameInput('');
        setSuccessMessage('Category created.');
      } else {
        await updateCategory(apiFetch, formMode.category.id, { name: trimmed });
        setFormMode(null);
        setNameInput('');
        setSuccessMessage('Category renamed.');
      }
      setReloadTick((t) => t + 1);
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      if (mapped.fieldErrors.name) {
        setNameError(mapped.fieldErrors.name);
      }
      if (mapped.formError) {
        setFormAlert({
          variant: mapped.isNetworkError ? 'warning' : 'error',
          message: mapped.formError
        });
      }
    } finally {
      formLockRef.current = false;
      setFormBusy(false);
    }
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
      await updateCategory(apiFetch, deactivateTarget.id, { is_active: false });
      setDeactivateTarget(null);
      setSuccessMessage('Category deactivated.');
      setReloadTick((t) => t + 1);
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      setDeactivateError(mapped.formError || 'Unable to deactivate category.');
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }

  async function handleReactivate(category) {
    if (actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    setActionBusy(true);
    setActionAlert(null);
    setSuccessMessage('');

    try {
      await updateCategory(apiFetch, category.id, { is_active: true });
      setSuccessMessage('Category reactivated.');
      setReloadTick((t) => t + 1);
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      setActionAlert({
        variant: mapped.isNetworkError ? 'warning' : 'error',
        message: mapped.formError || 'Unable to reactivate category.'
      });
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }

  const columns = [
    {
      key: 'name',
      header: 'Category',
      render: (row) => <span className="font-semibold text-ink">{row.name}</span>
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) =>
        row.is_active ? (
          <span className="inline-flex rounded border border-pine/30 bg-pine-tint px-2 py-0.5 text-xs font-semibold text-pine">
            Active
          </span>
        ) : (
          <span className="inline-flex rounded border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-ink-muted">
            Inactive
          </span>
        )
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
            onClick={() => openRenameForm(row)}
          >
            Rename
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
        title="Categories"
        actions={
          isAdmin && !formMode ? (
            <Button variant="primary" onClick={openCreateForm}>
              New category
            </Button>
          ) : null
        }
      />

      {successMessage ? <Alert variant="success">{successMessage}</Alert> : null}

      {actionAlert ? <Alert variant={actionAlert.variant}>{actionAlert.message}</Alert> : null}

      {isAdmin && formMode ? (
        <section className="rounded-md border border-border bg-panel p-6 shadow-2xs">
          <h2 className="text-lg font-bold text-ink">
            {formMode.type === 'create'
              ? 'New category'
              : `Rename category: ${formMode.category.name}`}
          </h2>

          {formAlert ? (
            <div className="mt-4">
              <Alert variant={formAlert.variant}>{formAlert.message}</Alert>
            </div>
          ) : null}

          <form onSubmit={handleFormSubmit} className="mt-4 max-w-md space-y-4" noValidate>
            <TextField
              id="category-name"
              name="name"
              label="Category name"
              required
              value={nameInput}
              error={nameError}
              onChange={(event) => {
                setNameInput(event.target.value);
                setNameError('');
              }}
              placeholder="Groceries"
            />

            <div className="flex flex-wrap gap-3">
              <Button type="submit" variant="primary" disabled={formBusy}>
                {formBusy
                  ? 'Saving...'
                  : formMode.type === 'create'
                    ? 'Create category'
                    : 'Save name'}
              </Button>
              <Button
                variant="secondary"
                disabled={formBusy}
                onClick={() => {
                  setFormMode(null);
                  setNameInput('');
                  setNameError('');
                  setFormAlert(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section
        aria-label="Category filters"
        className="rounded-md border border-border bg-panel p-4 shadow-2xs"
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <TextField
            id="categories-search"
            type="search"
            label="Search categories"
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
            placeholder="Search by category name"
          />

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

      {listState === 'loading' ? <LoadingState message="Loading categories..." /> : null}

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
        queryState.search ? (
          <EmptyState
            title="No matching categories"
            description="No categories match your current search."
            action={
              <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                Clear search
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="No categories yet"
            description="No product categories have been created yet."
            action={
              isAdmin ? (
                <Button variant="primary" size="sm" onClick={openCreateForm}>
                  New category
                </Button>
              ) : null
            }
          />
        )
      ) : null}

      {listState === 'ready' && items.length > 0 ? (
        <>
          <Table
            caption="Product categories"
            columns={columns}
            rows={items}
            getRowKey={(row) => row.id}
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

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title="Deactivate category?"
        description={
          deactivateTarget
            ? `Deactivating "${deactivateTarget.name}" hides the item from shoppers, including active products in this category.`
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
