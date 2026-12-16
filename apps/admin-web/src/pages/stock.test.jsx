import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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

const INV_NORMAL = {
  id: 'inv-1',
  product_id: '11111111-1111-4111-8111-111111111111',
  quantity: 25,
  reorder_level: 10,
  product: {
    id: '11111111-1111-4111-8111-111111111111',
    sku: 'RICE-01',
    name: 'Basmati Rice 5kg',
    is_active: true,
    category: { id: 'c1', name: 'Grains', is_active: true }
  }
};

const INV_LOW = {
  id: 'inv-2',
  product_id: '22222222-2222-4222-8222-222222222222',
  quantity: 4,
  reorder_level: 5,
  product: {
    id: '22222222-2222-4222-8222-222222222222',
    sku: 'TEA-02',
    name: 'Ilam Green Tea',
    is_active: true,
    category: { id: 'c2', name: 'Beverages', is_active: true }
  }
};

const INV_ZERO = {
  id: 'inv-3',
  product_id: '33333333-3333-4333-8333-333333333333',
  quantity: 0,
  reorder_level: 3,
  product: {
    id: '33333333-3333-4333-8333-333333333333',
    sku: 'MILK-03',
    name: 'UHT Milk 1L',
    is_active: false,
    category: { id: 'c3', name: 'Dairy', is_active: true }
  }
};

const INV_NEGATIVE = {
  id: 'inv-4',
  product_id: '44444444-4444-4444-8444-444444444444',
  quantity: -3,
  reorder_level: 2,
  product: {
    id: '44444444-4444-4444-8444-444444444444',
    sku: 'CAKE-04',
    name: 'Holiday Plum Cake',
    is_active: true,
    category: { id: 'c4', name: 'Seasonal', is_active: false }
  }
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

function renderStockApp(user = ADMIN_USER) {
  const session = createAuthSession({ apiBaseUrl: API_BASE_URL });
  return {
    session,
    userObj: user,
    ...render(<App session={session} initialEntries={['/stock']} />)
  };
}

describe('S1-7C Stock & Inventory Screens', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('lists stock with shelf labels, negative/zero/low/inactive status badges, accessible table roles, debounced search, low-stock toggle, and pagination', async () => {
    const user = userEvent.setup();
    const listQueries = [];
    let lowStockCalls = 0;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory/low-stock`)) {
        lowStockCalls += 1;
        return jsonResponse({
          status: 'ok',
          data: {
            items: [INV_LOW],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`)) {
        const parsed = new URL(url);
        const query = Object.fromEntries(parsed.searchParams.entries());
        listQueries.push(query);

        if (query.search === 'Basmati') {
          return jsonResponse({
            status: 'ok',
            data: {
              items: [INV_NORMAL],
              pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
            }
          });
        }

        return jsonResponse({
          status: 'ok',
          data: {
            items: [INV_NORMAL, INV_LOW, INV_ZERO, INV_NEGATIVE],
            pagination: { page: Number(query.page || 1), limit: 20, total: 45, total_pages: 3 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(ADMIN_USER);

    const table = await screen.findByRole('table', { name: 'Product inventory levels' });
    expect(within(table).getAllByRole('row')).toHaveLength(5); // 1 header + 4 items
    expect(within(table).getAllByRole('cell').length).toBeGreaterThanOrEqual(20);

    expect(screen.getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(screen.getByText('RICE-01')).toBeInTheDocument();
    expect(screen.getByText('-3')).toBeInTheDocument();
    expect(screen.getByText('Below zero')).toBeInTheDocument();
    expect(screen.getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByText('In stock')).toBeInTheDocument();
    expect(screen.getAllByText('Low stock').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('Category inactive')).toBeInTheDocument();

    // Pagination Next -> page 2.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(listQueries[listQueries.length - 1].page).toBe('2');
    });

    // Debounced search resets back to page 1.
    await user.type(screen.getByLabelText(/search stock/i), 'Basmati');
    await waitFor(
      () => {
        const latest = listQueries[listQueries.length - 1];
        expect(latest.search).toBe('Basmati');
        expect(latest.page).toBe('1');
      },
      { timeout: 1000 }
    );
    expect(screen.queryByText('Holiday Plum Cake')).not.toBeInTheDocument();

    // Switch to Low stock only -> hits /low-stock, disables search, resets page cleanly.
    await user.click(screen.getByRole('button', { name: 'Low stock only' }));
    await waitFor(() => {
      expect(lowStockCalls).toBe(1);
    });
    expect(screen.getByLabelText(/search stock/i)).toBeDisabled();
    expect(await screen.findByText('Ilam Green Tea')).toBeInTheDocument();
  });

  it('ignores stale slow search responses and renders loading, error-with-retry, empty, and no-results states', async () => {
    const user = userEvent.setup();
    const slowOldSearch = deferred();
    let failInitial = true;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`)) {
        if (failInitial) {
          return jsonResponse({ status: 'error', error: { message: 'Inventory timeout' } }, 503);
        }
        const search = new URL(url).searchParams.get('search');
        if (search === 'Old') {
          return slowOldSearch.promise;
        }
        if (search === 'New') {
          return jsonResponse({
            status: 'ok',
            data: { items: [INV_LOW], pagination: { page: 1, limit: 20, total: 1, total_pages: 1 } }
          });
        }
        if (search === 'Missing') {
          return jsonResponse({
            status: 'ok',
            data: { items: [], pagination: { page: 1, limit: 20, total: 0, total_pages: 0 } }
          });
        }
        return jsonResponse({
          status: 'ok',
          data: {
            items: [INV_NORMAL],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(ADMIN_USER);

    expect(await screen.findByRole('alert')).toHaveTextContent('Inventory timeout');
    failInitial = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/search stock/i);
    await user.type(searchInput, 'Old{Enter}');
    await user.clear(searchInput);
    await user.type(searchInput, 'New{Enter}');

    expect(await screen.findByText('Ilam Green Tea')).toBeInTheDocument();

    slowOldSearch.resolve(
      jsonResponse({
        status: 'ok',
        data: { items: [INV_ZERO], pagination: { page: 1, limit: 20, total: 1, total_pages: 1 } }
      })
    );
    await Promise.resolve();
    expect(screen.getByText('Ilam Green Tea')).toBeInTheDocument();
    expect(screen.queryByText('UHT Milk 1L')).not.toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'Missing{Enter}');
    expect(
      await screen.findByRole('heading', { name: 'No matching stock records' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByText('Basmati Rice 5kg')).toBeInTheDocument();
  });

  it('displays paginated movement history newest-first with readable local time, negative marker, and returns focus on Close', async () => {
    const user = userEvent.setup();
    const requestedPages = [];

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'staff-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: STAFF_USER } });
      }
      if (
        url ===
        `${API_BASE_URL}/api/v1/inventory/${INV_NEGATIVE.product_id}/movements?page=1&limit=20`
      ) {
        requestedPages.push(1);
        return jsonResponse({
          status: 'ok',
          data: {
            items: [
              {
                id: 'm1',
                change: -5,
                quantity_after: -3,
                reason: 'sale',
                note: 'POS checkout batch',
                created_at: '2026-12-15T10:15:30.000Z',
                actor: { id: 'u2', name: 'Sita Staff', role: 'staff' }
              }
            ],
            pagination: { page: 1, limit: 20, total: 25, total_pages: 2 }
          }
        });
      }
      if (
        url ===
        `${API_BASE_URL}/api/v1/inventory/${INV_NEGATIVE.product_id}/movements?page=2&limit=20`
      ) {
        requestedPages.push(2);
        return jsonResponse({
          status: 'ok',
          data: {
            items: [
              {
                id: 'm2',
                change: 10,
                quantity_after: 10,
                reason: 'restock',
                note: null,
                created_at: '2026-12-14T08:00:00.000Z',
                actor: { id: 'u1', name: 'Asha Admin', role: 'admin' }
              }
            ],
            pagination: { page: 2, limit: 20, total: 25, total_pages: 2 }
          }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`)) {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [INV_NEGATIVE],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(STAFF_USER);
    await screen.findByText('Holiday Plum Cake');

    // Staff must NOT see admin write controls.
    expect(screen.queryByRole('button', { name: 'Adjust stock' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reorder level' })).not.toBeInTheDocument();

    const historyBtn = screen.getByRole('button', { name: 'History' });
    await user.click(historyBtn);

    const historyRegion = await screen.findByRole('region', {
      name: /movement history for holiday plum cake/i
    });
    expect(within(historyRegion).getByText('-5')).toBeInTheDocument();
    expect(within(historyRegion).getByText('sale')).toBeInTheDocument();
    expect(within(historyRegion).getByText('POS checkout batch')).toBeInTheDocument();
    expect(within(historyRegion).getByText('Sita Staff (staff)')).toBeInTheDocument();
    expect(
      within(historyRegion).getByText(new Date('2026-12-15T10:15:30.000Z').toLocaleString())
    ).toBeInTheDocument();
    expect(within(historyRegion).getAllByRole('cell').length).toBeGreaterThanOrEqual(6);

    await user.click(within(historyRegion).getByRole('button', { name: 'Next' }));
    expect(await within(historyRegion).findByText('+10')).toBeInTheDocument();
    expect(within(historyRegion).getByText('Asha Admin (admin)')).toBeInTheDocument();
    expect(requestedPages).toEqual([1, 2]);

    await user.click(within(historyRegion).getByRole('button', { name: 'Close' }));
    expect(historyBtn).toHaveFocus();
  });

  it('adjusts stock with Estimated preview, request_id lifecycle, Check current stock, replay notice, below-zero error, double-submit block, and unsaved guard', async () => {
    const user = userEvent.setup();
    const adjustRequests = [];
    let adjustPhase = 'network-error';
    const slowAdjust = deferred();

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (
        url === `${API_BASE_URL}/api/v1/inventory/${INV_LOW.product_id}` &&
        options.method === 'GET'
      ) {
        return jsonResponse({
          status: 'ok',
          data: { inventory: { ...INV_LOW, quantity: 14 } }
        });
      }
      if (
        url === `${API_BASE_URL}/api/v1/inventory/${INV_LOW.product_id}/adjust` &&
        options.method === 'POST'
      ) {
        const body = JSON.parse(options.body);
        adjustRequests.push(body);
        if (adjustPhase === 'network-error') {
          throw new TypeError('Failed to fetch');
        }
        if (adjustPhase === 'replay') {
          return jsonResponse({
            status: 'ok',
            data: {
              replayed: true,
              movement: {
                id: 'm-1',
                change: 10,
                quantity_after: 14,
                reason: 'restock',
                note: 'Batch 1'
              },
              quantity_after: 14
            }
          });
        }
        if (adjustPhase === 'slow-fresh') {
          return slowAdjust.promise;
        }
        return jsonResponse(
          {
            status: 'error',
            error: {
              code: 'INSUFFICIENT_STOCK',
              message: 'Manual stock adjustment cannot reduce quantity below zero'
            }
          },
          400
        );
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`)) {
        return jsonResponse({
          status: 'ok',
          data: { items: [INV_LOW], pagination: { page: 1, limit: 20, total: 1, total_pages: 1 } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(ADMIN_USER);
    await screen.findByText('Ilam Green Tea');

    const adjustBtn = screen.getByRole('button', { name: 'Adjust stock' });
    await user.click(adjustBtn);

    // Restock validation & below-zero error beside change field.
    const changeInput = screen.getByLabelText('Quantity change');
    const reasonSelect = screen.getByLabelText('Reason');

    await user.type(changeInput, '-2');
    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(
      await screen.findByText(/restock adjustment change must be positive/i)
    ).toBeInTheDocument();

    await user.selectOptions(reasonSelect, 'damage');
    await user.clear(changeInput);
    await user.type(changeInput, '-5');
    expect(screen.getByText(/estimated new quantity/i).parentElement).toHaveTextContent('-1');
    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(await screen.findByText(/cannot reduce quantity below zero/i)).toBeInTheDocument();
    expect(changeInput).toHaveValue('-5');

    // Unsaved changes guard blocks navigation while form is dirty, with generic text and Stay keeping input.
    await user.click(screen.getByRole('link', { name: 'Categories' }));
    const navDialog = screen.getByRole('dialog', { name: /discard unsaved changes/i });
    expect(navDialog).toHaveTextContent(
      /you have unsaved changes\. leaving now will discard them\./i
    );
    await user.click(within(navDialog).getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText('Quantity change')).toHaveValue('-5');

    // Fill valid restock +10 and hit network error -> unknown outcome + Check current stock + same request_id on retry.
    await user.selectOptions(reasonSelect, 'restock');
    await user.clear(changeInput);
    await user.type(changeInput, '10');
    await user.type(screen.getByLabelText('Note (optional)'), 'Batch 1');
    expect(screen.getByText(/estimated new quantity/i).parentElement).toHaveTextContent('14');

    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /whether the adjustment succeeded is unknown/i
    );

    // Check current stock reloads 14 and keeps typed inputs intact.
    await user.click(screen.getByRole('button', { name: 'Check current stock' }));
    expect(await screen.findByText(/current quantity: 14/i)).toBeInTheDocument();
    expect(changeInput).toHaveValue('10');

    // Retry without changing fields -> uses EXACT SAME request_id and detects server replay!
    adjustPhase = 'replay';
    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(adjustRequests[1].request_id).toBe(adjustRequests[0].request_id);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This adjustment was already recorded'
    );
    expect(adjustBtn).toHaveFocus();

    // Open again, edit field, check request_id changed, test double-submit block & server quantity_after authoritative update.
    await user.click(adjustBtn);
    adjustPhase = 'slow-fresh';
    await user.selectOptions(screen.getByLabelText('Reason'), 'correction');
    await user.type(screen.getByLabelText('Quantity change'), '6');
    const applyBtn = screen.getByRole('button', { name: 'Apply adjustment' });
    await user.click(applyBtn);
    await user.click(applyBtn);
    expect(adjustRequests).toHaveLength(3);
    expect(adjustRequests[2].request_id).not.toBe(adjustRequests[1].request_id);

    // Server returns quantity_after: 25 (differs from 14 + 6 = 20 due to concurrent activity) -> trust server quantity_after!
    slowAdjust.resolve(
      jsonResponse({
        status: 'ok',
        data: {
          replayed: false,
          movement: {
            id: 'm-2',
            change: 6,
            quantity_after: 25,
            reason: 'correction',
            created_at: new Date().toISOString()
          },
          quantity_after: 25
        }
      })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/new quantity: 25/i);
    expect(screen.getByText('25')).toBeInTheDocument();
    expect(adjustBtn).toHaveFocus();
  });

  it('shows a fresh retry as successful when the browser clock is ahead of the server', async () => {
    const user = userEvent.setup();
    const adjustRequests = [];
    let adjustAttempt = 0;
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2030-01-01T00:00:00.000Z').getTime());

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`) && options.method !== 'POST') {
        return jsonResponse({
          status: 'ok',
          data: {
            items: [INV_LOW],
            pagination: { page: 1, limit: 20, total: 1, total_pages: 1 }
          }
        });
      }
      if (
        url === `${API_BASE_URL}/api/v1/inventory/${INV_LOW.product_id}/adjust` &&
        options.method === 'POST'
      ) {
        adjustRequests.push(JSON.parse(options.body));
        adjustAttempt += 1;
        if (adjustAttempt === 1) {
          throw new TypeError('Failed to fetch');
        }
        return jsonResponse({
          status: 'ok',
          data: {
            replayed: false,
            movement: {
              id: 'm-fresh-retry',
              change: 10,
              quantity_after: 14,
              reason: 'restock',
              created_at: '2020-01-01T00:00:00.000Z'
            },
            quantity_after: 14
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(ADMIN_USER);
    await screen.findByText('Ilam Green Tea');
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.type(screen.getByLabelText('Quantity change'), '10');
    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /whether the adjustment succeeded is unknown/i
    );

    await user.click(screen.getByRole('button', { name: 'Apply adjustment' }));
    expect(adjustRequests[1].request_id).toBe(adjustRequests[0].request_id);
    expect(await screen.findByRole('alert')).toHaveTextContent(/stock updated for ilam green tea/i);
    expect(screen.queryByText(/this adjustment was already recorded/i)).not.toBeInTheDocument();
  });

  it('updates reorder level, rejects blank values instead of treating as 0, and returns focus on Close', async () => {
    const user = userEvent.setup();
    const patches = [];

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: ADMIN_USER } });
      }
      if (
        url === `${API_BASE_URL}/api/v1/inventory/${INV_LOW.product_id}/reorder-level` &&
        options.method === 'PATCH'
      ) {
        const body = JSON.parse(options.body);
        patches.push(body);
        return jsonResponse({
          status: 'ok',
          data: { inventory: { ...INV_LOW, reorder_level: body.reorder_level } }
        });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/inventory`)) {
        return jsonResponse({
          status: 'ok',
          data: { items: [INV_LOW], pagination: { page: 1, limit: 20, total: 1, total_pages: 1 } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStockApp(ADMIN_USER);
    await screen.findByText('Ilam Green Tea');

    const reorderBtn = screen.getByRole('button', { name: 'Reorder level' });
    await user.click(reorderBtn);

    const input = screen.getByLabelText('Reorder level');
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Save reorder level' }));
    expect(await screen.findByText('Reorder level is required')).toBeInTheDocument();
    expect(patches).toHaveLength(0);

    await user.type(input, '12');
    await user.click(screen.getByRole('button', { name: 'Save reorder level' }));

    expect(patches).toEqual([{ reorder_level: 12 }]);
    expect(await screen.findByRole('alert')).toHaveTextContent(/reorder level updated.*12/i);
    expect(reorderBtn).toHaveFocus();
  });
});
