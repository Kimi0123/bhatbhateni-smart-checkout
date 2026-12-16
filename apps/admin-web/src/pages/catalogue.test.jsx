import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App.jsx';
import { createAuthSession } from '../lib/authSession.js';

const API_BASE_URL = 'http://localhost:4000';

const ADMIN_USER = {
  id: 'u-admin-1',
  name: 'Asha Admin',
  email: 'admin@example.com',
  role: 'admin',
  is_active: true
};

const STAFF_USER = {
  id: 'u-staff-1',
  name: 'Sita Staff',
  email: 'staff@example.com',
  role: 'staff',
  is_active: true
};

const ACTIVE_CATEGORY = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Grains',
  is_active: true
};

const SECOND_ACTIVE_CATEGORY = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Beverages',
  is_active: true
};

const INACTIVE_CATEGORY = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Seasonal',
  is_active: false
};

const SAMPLE_PRODUCT = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  category_id: ACTIVE_CATEGORY.id,
  sku: 'GRAIN-RICE-5KG',
  name: 'Basmati Rice 5kg',
  description: 'Aged long grain rice',
  price_paisa: 125050,
  weight_grams: 5000,
  is_active: true,
  category: ACTIVE_CATEGORY,
  codes: [
    {
      id: 'c1',
      product_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type: 'barcode',
      code: '00123456'
    }
  ]
};

const HIDDEN_CATEGORY_PRODUCT = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  category_id: INACTIVE_CATEGORY.id,
  sku: 'SEAS-GIFT-01',
  name: 'Festive Tea Tin',
  description: null,
  price_paisa: 45000,
  weight_grams: 250,
  is_active: true,
  category: INACTIVE_CATEGORY,
  codes: [
    { id: 'c2', product_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', type: 'qr', code: 'FESTIVE_01' }
  ]
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderAuthenticatedApp(user, initialEntries = ['/products']) {
  const session = createAuthSession({ apiBaseUrl: API_BASE_URL });
  return {
    session,
    ...render(<App session={session} initialEntries={initialEntries} />)
  };
}

describe('S1-7B Product & Category Management', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('lists products with shelf-label price, SKU, category, active/hidden status, debounced search resetting to page 1, and category/inactive filters', async () => {
    const user = userEvent.setup();
    const productRequests = [];

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY, SECOND_ACTIVE_CATEGORY, INACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 3, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`)) {
        const parsed = new URL(url);
        const query = Object.fromEntries(parsed.searchParams.entries());
        productRequests.push(query);

        if (query.include_inactive === 'true' && query.search === 'Tea') {
          return jsonResponse({
            status: 'ok',
            data: {
              items: [HIDDEN_CATEGORY_PRODUCT],
              pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
            }
          });
        }

        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT, HIDDEN_CATEGORY_PRODUCT],
            pagination: { page: Number(query.page || 1), limit: 20, total: 35, total_pages: 2 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);

    const productsTable = await screen.findByRole('table', { name: 'Product catalogue' });
    expect(within(productsTable).getAllByRole('row')).toHaveLength(3);
    expect(within(productsTable).getAllByRole('cell').length).toBeGreaterThanOrEqual(10);
    expect(screen.getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(screen.getByText('GRAIN-RICE-5KG')).toBeInTheDocument();
    expect(screen.getByText('1250.50')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Hidden: category inactive')).toBeInTheDocument();

    // Move to page 2 first.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(productRequests.some((q) => q.page === '2')).toBe(true);
    });

    // Toggling "Show inactive" resets to page 1.
    await user.click(screen.getByLabelText(/show inactive/i));
    await waitFor(() => {
      const latest = productRequests[productRequests.length - 1];
      expect(latest.page).toBe('1');
      expect(latest.include_inactive).toBe('true');
    });

    // Move to page 2 again, then type in debounced search -> sends page 1 after debounce.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(productRequests[productRequests.length - 1].page).toBe('2');
    });

    await user.type(screen.getByLabelText(/search products/i), 'Tea');
    await waitFor(
      () => {
        const latest = productRequests[productRequests.length - 1];
        expect(latest.search).toBe('Tea');
        expect(latest.page).toBe('1');
      },
      { timeout: 1000 }
    );
    expect(await screen.findByText('Festive Tea Tin')).toBeInTheDocument();
    expect(screen.queryByText('Basmati Rice 5kg')).not.toBeInTheDocument();

    // Changing category resets to page 1 too.
    await user.selectOptions(screen.getByLabelText('Category'), ACTIVE_CATEGORY.id);
    await waitFor(() => {
      const latest = productRequests[productRequests.length - 1];
      expect(latest.category_id).toBe(ACTIVE_CATEGORY.id);
      expect(latest.page).toBe('1');
    });
  });

  it('ignores slow earlier search responses so old results never overwrite newer ones', async () => {
    const user = userEvent.setup();
    const slowSearchDeferred = deferred();

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`)) {
        const parsed = new URL(url);
        const search = parsed.searchParams.get('search');
        if (search === 'Old') {
          return slowSearchDeferred.promise;
        }
        if (search === 'New') {
          return jsonResponse({
            status: 'ok',
            data: {
              items: [{ ...SAMPLE_PRODUCT, id: 'p-new', name: 'New Jasmine Tea', sku: 'TEA-NEW' }],
              pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
            }
          });
        }
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/search products/i);
    await user.type(searchInput, 'Old{Enter}');
    await user.clear(searchInput);
    await user.type(searchInput, 'New{Enter}');

    expect(await screen.findByText('New Jasmine Tea')).toBeInTheDocument();

    // Now resolve the stale "Old" response -> must NOT replace "New Jasmine Tea".
    slowSearchDeferred.resolve(
      jsonResponse({
        status: 'ok',
        data: {
          items: [{ ...SAMPLE_PRODUCT, id: 'p-old', name: 'Stale Old Product', sku: 'OLD-1' }],
          pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
        }
      })
    );

    await Promise.resolve();
    expect(screen.getByText('New Jasmine Tea')).toBeInTheDocument();
    expect(screen.queryByText('Stale Old Product')).not.toBeInTheDocument();
  });

  it('shows no-results with clear filters and error state with retry recovery', async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`)) {
        if (shouldFail) {
          return jsonResponse(
            { status: 'error', error: { message: 'Database temporarily unavailable' } },
            503
          );
        }
        const parsed = new URL(url);
        if (parsed.searchParams.get('search') === 'Nonexistent') {
          return jsonResponse({
            status: 'ok',
            data: { items: [], pagination: { page: 1, limit: 20, total: 0, total_pages: 0 } }
          });
        }
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);

    expect(await screen.findByRole('alert')).toHaveTextContent('Database temporarily unavailable');
    shouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/search products/i), 'Nonexistent{Enter}');
    expect(
      await screen.findByRole('heading', { name: 'No matching products' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();
  });

  it('creates a product with integer paisa price, leading-zero barcode text, 1..5 code controls, validation/409 field errors, double-submit guard, and network failure handling', async () => {
    const user = userEvent.setup();
    const createPayloads = [];
    let createMode = '409-sku';
    const slowCreateDeferred = deferred();

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY, INACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 2, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: { items: [], pagination: { page: 1, limit: 20, total: 0, total_pages: 0 } }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/products` && options.method === 'POST') {
        createPayloads.push(JSON.parse(options.body));
        if (createMode === '409-sku') {
          return jsonResponse(
            {
              status: 'error',
              error: {
                code: 'SKU_ALREADY_EXISTS',
                message: 'A product with this SKU already exists'
              }
            },
            409
          );
        }
        if (createMode === '400-code') {
          return jsonResponse(
            {
              status: 'error',
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Request validation failed',
                details: [{ path: 'codes.0.code', message: 'Barcode must be 8 to 14 digits' }]
              }
            },
            400
          );
        }
        if (createMode === 'network') {
          throw new TypeError('Failed to fetch');
        }
        return slowCreateDeferred.promise;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);
    await screen.findByRole('heading', { name: 'No products yet' });
    await user.click(screen.getAllByRole('button', { name: 'New product' })[0]);

    // Create dropdown must NOT offer inactive categories.
    const categorySelect = screen.getByLabelText('Category');
    expect(within(categorySelect).getByRole('option', { name: 'Grains' })).toBeInTheDocument();
    expect(
      within(categorySelect).queryByRole('option', { name: /Seasonal/i })
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Product name'), 'Oat Milk');
    await user.type(screen.getByLabelText('SKU'), 'oat-milk-1l');
    await user.selectOptions(categorySelect, ACTIVE_CATEGORY.id);
    await user.type(screen.getByLabelText('Price (Rs)'), '19.995');
    await user.type(screen.getByLabelText('Weight (grams)'), '1000');
    await user.type(screen.getByLabelText('Code 1 value'), '00123456');

    // Client rejects > 2 decimal places without calling API.
    await user.click(screen.getByRole('button', { name: 'Create product' }));
    expect(await screen.findByText(/cannot have more than 2 decimal places/i)).toBeInTheDocument();
    expect(createPayloads).toHaveLength(0);

    // Fix price -> 409 SKU error renders beside SKU and keeps all typed values.
    const priceInput = screen.getByLabelText('Price (Rs)');
    await user.clear(priceInput);
    await user.type(priceInput, '19.99');
    await user.click(screen.getByRole('button', { name: 'Create product' }));

    expect(await screen.findByText('A product with this SKU already exists')).toBeInTheDocument();
    expect(screen.getByLabelText('Product name')).toHaveValue('Oat Milk');
    expect(screen.getByLabelText('Code 1 value')).toHaveValue('00123456');

    // Add up to 5 codes, then remove back to 1.
    for (let i = 0; i < 4; i += 1) {
      await user.click(screen.getByRole('button', { name: 'Add code' }));
    }
    expect(screen.queryByRole('button', { name: 'Add code' })).not.toBeInTheDocument();
    for (let i = 0; i < 4; i += 1) {
      await user.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    }

    // 400 validation detail error maps beside Code 1 value.
    createMode = '400-code';
    await user.click(screen.getByRole('button', { name: 'Create product' }));
    expect(await screen.findByText('Barcode must be 8 to 14 digits')).toBeInTheDocument();

    // Network error shows unknown-outcome warning and keeps typed values.
    createMode = 'network';
    await user.click(screen.getByRole('button', { name: 'Create product' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /whether the save succeeded is unknown/i
    );
    expect(screen.getByLabelText('Price (Rs)')).toHaveValue('19.99');

    // Slow submit blocks double-clicking and sends integer paisa + leading-zero barcode string.
    createMode = 'success';
    const submitBtn = screen.getByRole('button', { name: 'Create product' });
    await user.click(submitBtn);
    await user.click(submitBtn);

    const lastPayload = createPayloads[createPayloads.length - 1];
    expect(lastPayload.price_paisa).toBe(1999);
    expect(lastPayload.sku).toBe('OAT-MILK-1L');
    expect(lastPayload.codes).toEqual([{ type: 'barcode', code: '00123456' }]);
    expect(createPayloads.filter((p) => p === lastPayload)).toHaveLength(1);

    slowCreateDeferred.resolve(
      jsonResponse(
        {
          status: 'ok',
          data: { product: { ...SAMPLE_PRODUCT, id: 'p-created', name: 'Oat Milk' } }
        },
        201
      )
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Product created.');
  });

  it('edits only changed fields, preserves current inactive category, warns before discarding unsaved edits, and handles deactivate/reactivate with focus-trapped dialog', async () => {
    const user = userEvent.setup();
    const patchPayloads = [];

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY, INACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 2, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [HIDDEN_CATEGORY_PRODUCT, { ...SAMPLE_PRODUCT, is_active: false }],
            pagination: { page: 1, limit: 20, total: 2, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products/`) && options.method === 'PATCH') {
        const body = JSON.parse(options.body);
        patchPayloads.push(body);
        return jsonResponse({
          status: 'ok',
          data: { product: { ...HIDDEN_CATEGORY_PRODUCT, ...body } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);
    await screen.findByText('Festive Tea Tin');

    // Edit product whose category is inactive -> keeps current inactive category visible in dropdown.
    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    await user.click(editButtons[0]);

    const categorySelect = screen.getByLabelText('Category');
    expect(
      within(categorySelect).getByRole('option', { name: 'Seasonal (inactive)' })
    ).toBeInTheDocument();

    // Dirty check warns before discarding unsaved edits.
    const nameInput = screen.getByLabelText('Product name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Festive Gift Tea');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    const discardDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    expect(discardDialog).toBeInTheDocument();
    await user.click(within(discardDialog).getByRole('button', { name: 'Stay' }));

    // Save edit -> ONLY changed field (`name`) is sent, NOT `codes`!
    await user.click(screen.getByRole('button', { name: 'Save product' }));
    expect(patchPayloads[0]).toEqual({ name: 'Festive Gift Tea' });
    expect(patchPayloads[0]).not.toHaveProperty('codes');
    expect(await screen.findByRole('alert')).toHaveTextContent('Product updated.');

    // Deactivate triggers in-page dialog mentioning hiding from shoppers, traps focus, and shows success.
    const deactivateBtn = screen.getByRole('button', { name: 'Deactivate' });
    await user.click(deactivateBtn);

    const dialog = screen.getByRole('dialog', { name: /deactivate product/i });
    expect(dialog).toHaveTextContent(/hides the item from shoppers/i);

    const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirmBtn = within(dialog).getByRole('button', { name: 'Deactivate' });
    expect(cancelBtn).toHaveFocus();

    // Tab wraps focus strictly between dialog buttons.
    await user.tab();
    expect(confirmBtn).toHaveFocus();
    await user.tab();
    expect(cancelBtn).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirmBtn).toHaveFocus();

    await user.click(confirmBtn);
    expect(patchPayloads[1]).toEqual({ is_active: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('Product deactivated.');

    // Reactivate row sends { is_active: true } and shows success.
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    expect(patchPayloads[2]).toEqual({ is_active: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Product reactivated.');
  });

  it('supports admin category list, create, rename, deactivate, and reactivate with field errors and success messages', async () => {
    const user = userEvent.setup();
    let createConflict = true;
    const categoryPatches = [];

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY, INACTIVE_CATEGORY],
            pagination: { page: 1, limit: 20, total: 2, total_pages: 1 }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/categories` && options.method === 'POST') {
        if (createConflict) {
          return jsonResponse(
            {
              status: 'error',
              error: {
                code: 'CATEGORY_ALREADY_EXISTS',
                message: 'A category with this name already exists'
              }
            },
            409
          );
        }
        return jsonResponse(
          { status: 'ok', data: { category: { id: 'c-new', name: 'Dairy', is_active: true } } },
          201
        );
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories/`) && options.method === 'PATCH') {
        const body = JSON.parse(options.body);
        categoryPatches.push(body);
        return jsonResponse({
          status: 'ok',
          data: { category: { ...ACTIVE_CATEGORY, ...body } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/categories']);
    expect(await screen.findByText('Grains')).toBeInTheDocument();

    // Create category with 409 error -> shown beside field and keeps typed value.
    await user.click(screen.getByRole('button', { name: 'New category' }));
    await user.type(screen.getByLabelText('Category name'), 'Dairy');
    await user.click(screen.getByRole('button', { name: 'Create category' }));

    expect(await screen.findByText('A category with this name already exists')).toBeInTheDocument();
    expect(screen.getByLabelText('Category name')).toHaveValue('Dairy');

    createConflict = false;
    await user.click(screen.getByRole('button', { name: 'Create category' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Category created.');

    // Rename category.
    await user.click(screen.getAllByRole('button', { name: 'Rename' })[0]);
    const renameInput = screen.getByLabelText('Category name');
    await user.clear(renameInput);
    await user.type(renameInput, 'Whole Grains');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(categoryPatches[0]).toEqual({ name: 'Whole Grains' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Category renamed.');

    // Deactivate with confirmation dialog.
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog', { name: /deactivate category/i });
    expect(dialog).toHaveTextContent(/hides the item from shoppers/i);
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(categoryPatches[1]).toEqual({ is_active: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('Category deactivated.');

    // Reactivate category.
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    expect(categoryPatches[2]).toEqual({ is_active: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Category reactivated.');
  });

  it('renders staff view-only on Products and Categories with zero admin write or inactive controls', async () => {
    const user = userEvent.setup();

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'staff-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: STAFF_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(STAFF_USER, ['/products']);
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();

    expect(screen.queryByLabelText(/show inactive/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new product/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Categories' }));
    expect(await screen.findByText('Grains')).toBeInTheDocument();

    expect(screen.queryByLabelText(/show inactive/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new category/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
  });

  it('blocks sidebar links, mobile menu links, and logout when product form has unsaved changes, and keeps typed values on Stay', async () => {
    const user = userEvent.setup();
    let logoutCount = 0;

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/logout`) {
        logoutCount += 1;
        return jsonResponse({ status: 'ok', data: { message: 'Logged out' } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);
    await screen.findByText('Basmati Rice 5kg');

    // Open Create form and type unsaved edits.
    await user.click(screen.getByRole('button', { name: 'New product' }));
    await user.type(screen.getByLabelText('Product name'), 'Unsaved Honey');
    await user.type(screen.getByLabelText('SKU'), 'HONEY-500G');

    // 1. Sidebar link click -> ConfirmDialog opens, "Stay" preserves typed values.
    await user.click(screen.getByRole('link', { name: 'Categories' }));
    const sidebarDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    expect(sidebarDialog).toBeInTheDocument();
    await user.click(within(sidebarDialog).getByRole('button', { name: 'Stay' }));

    expect(
      screen.queryByRole('dialog', { name: /discard unsaved changes/i })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Product name')).toHaveValue('Unsaved Honey');
    expect(screen.getByLabelText('SKU')).toHaveValue('HONEY-500G');

    // 2. Mobile menu link click -> ConfirmDialog opens, "Stay" preserves typed values.
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const mobileDrawer = screen.getByRole('dialog', { name: /mobile navigation/i });
    await user.click(within(mobileDrawer).getByRole('link', { name: 'Home' }));

    const mobileDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    expect(mobileDialog).toBeInTheDocument();
    await user.click(within(mobileDialog).getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText('Product name')).toHaveValue('Unsaved Honey');

    // 3. Logout button click -> ConfirmDialog opens without calling /auth/logout, "Stay" keeps session & values.
    await user.click(screen.getByRole('button', { name: /log out/i }));
    const logoutDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    expect(logoutCount).toBe(0);
    await user.click(within(logoutDialog).getByRole('button', { name: 'Stay' }));
    expect(logoutCount).toBe(0);
    expect(screen.getByLabelText('Product name')).toHaveValue('Unsaved Honey');

    // Confirming logout proceeds and calls /auth/logout.
    await user.click(screen.getByRole('button', { name: /log out/i }));
    const confirmLogoutDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    await user.click(within(confirmLogoutDialog).getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('heading', { name: /store back office/i })).toBeInTheDocument();
    expect(logoutCount).toBe(1);
  });

  it('blocks browser Back navigation while product form is dirty and leaves without warning when unchanged or saved', async () => {
    const user = userEvent.setup();

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products/`) && options.method === 'PATCH') {
        const body = JSON.parse(options.body);
        return jsonResponse({
          status: 'ok',
          data: { product: { ...SAMPLE_PRODUCT, ...body } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    window.history.replaceState({}, '', '/');
    const session = createAuthSession({ apiBaseUrl: API_BASE_URL });
    render(<App session={session} />);

    // Navigate Home -> Products cleanly so browser history has `/` behind `/products`.
    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Products' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();

    // Open Edit without modifying anything -> navigating away via sidebar shows NO warning.
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Product name')).toHaveValue('Basmati Rice 5kg');
    await user.click(screen.getByRole('link', { name: 'Stock' }));
    expect(
      screen.queryByRole('dialog', { name: /discard unsaved changes/i })
    ).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Stock' })).toBeInTheDocument();

    // Return to Products, edit field -> dirty!
    await user.click(screen.getByRole('link', { name: 'Products' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const nameInput = screen.getByLabelText('Product name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Edited Basmati Rice');

    // Browser Back triggers ConfirmDialog -> clicking "Stay" keeps edited value on form.
    act(() => {
      window.history.back();
    });
    const backDialog = await screen.findByRole('dialog', { name: /discard unsaved changes/i });
    await user.click(within(backDialog).getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText('Product name')).toHaveValue('Edited Basmati Rice');

    // Save edit -> returns to list cleanly, and navigating away gives NO warning.
    await user.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Product updated.');
    await user.click(screen.getByRole('link', { name: 'Categories' }));
    expect(
      screen.queryByRole('dialog', { name: /discard unsaved changes/i })
    ).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Categories' })).toBeInTheDocument();
  });

  it('does not block forced logout when session expires while product form has unsaved changes', async () => {
    const user = userEvent.setup();
    let refreshAttempt = 0;

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        refreshAttempt += 1;
        if (refreshAttempt === 1) {
          return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
        }
        return jsonResponse(
          { status: 'error', error: { code: 'UNAUTHORIZED', message: 'Refresh expired' } },
          401
        );
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/categories`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [ACTIVE_CATEGORY],
            pagination: { page: 1, limit: 100, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/products`) && options.method === 'GET') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [SAMPLE_PRODUCT],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/products` && options.method === 'POST') {
        return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderAuthenticatedApp(ADMIN_USER, ['/products']);
    await screen.findByText('Basmati Rice 5kg');

    await user.click(screen.getByRole('button', { name: 'New product' }));
    await user.type(screen.getByLabelText('Product name'), 'Unsaved Item');
    await user.type(screen.getByLabelText('SKU'), 'UNSAVED-1');
    await user.selectOptions(screen.getByLabelText('Category'), ACTIVE_CATEGORY.id);
    await user.type(screen.getByLabelText('Price (Rs)'), '50');
    await user.type(screen.getByLabelText('Weight (grams)'), '100');
    await user.type(screen.getByLabelText('Code 1 value'), '2001234567893');

    // Submitting triggers 401 -> refresh returns 401 -> forced logout to /login without blocking dialog.
    await user.click(screen.getByRole('button', { name: 'Create product' }));

    expect(await screen.findByRole('heading', { name: /store back office/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: /discard unsaved changes/i })
    ).not.toBeInTheDocument();
  });
});
