import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App.jsx';
import { createAuthSession } from './lib/authSession.js';

const API_BASE_URL = 'http://localhost:4000';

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

class MockBroadcastChannel {
  static channels = new Map();

  constructor(name) {
    this.name = name;
    this.onmessage = null;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name).add(this);
  }

  postMessage(message) {
    const peers = MockBroadcastChannel.channels.get(this.name) || new Set();
    for (const peer of peers) {
      if (peer !== this && typeof peer.onmessage === 'function') {
        peer.onmessage({ data: message });
      }
    }
  }

  close() {
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
    this.onmessage = null;
  }

  static reset() {
    MockBroadcastChannel.channels.clear();
  }
}

describe('Admin Web S1-7A Auth, Session & Layout', () => {
  let originalFetch;
  let originalBroadcastChannel;
  let originalLocksDescriptor;
  let lockQueues;
  let lockRequestSpy;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    MockBroadcastChannel.reset();

    originalFetch = globalThis.fetch;
    originalBroadcastChannel = globalThis.BroadcastChannel;
    originalLocksDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');

    globalThis.BroadcastChannel = MockBroadcastChannel;

    lockQueues = new Map();
    lockRequestSpy = vi.fn((name, callback) => {
      const prev = lockQueues.get(name) || Promise.resolve();
      const next = prev.then(() => callback({ name }));
      lockQueues.set(
        name,
        next.catch(() => {})
      );
      return next;
    });

    Object.defineProperty(globalThis.navigator, 'locks', {
      configurable: true,
      value: { request: lockRequestSpy }
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    if (originalLocksDescriptor) {
      Object.defineProperty(globalThis.navigator, 'locks', originalLocksDescriptor);
    } else {
      delete globalThis.navigator.locks;
    }
    MockBroadcastChannel.reset();
    vi.restoreAllMocks();
  });

  function renderApp(sessionOptions = {}, initialEntries = ['/']) {
    const session = createAuthSession({ apiBaseUrl: API_BASE_URL, ...sessionOptions });
    return {
      session,
      ...render(
        <StrictMode>
          <App session={session} initialEntries={initialEntries} />
        </StrictMode>
      )
    };
  }

  it('allows admin login, displays API health, navigates placeholder routes, and keeps tokens out of Web Storage', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        expect(options.credentials).toBe('include');
        return jsonResponse(
          { status: 'error', error: { code: 'UNAUTHORIZED', message: 'No refresh cookie' } },
          401
        );
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        expect(options.credentials).toBe('include');
        return jsonResponse({
          status: 'ok',
          data: {
            accessToken: 'secret-admin-jwt',
            tokenType: 'Bearer',
            expiresIn: 900,
            user: {
              id: 'u-admin-1',
              name: 'Asha Admin',
              email: 'admin@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({
          status: 'ok',
          service: 'bhatbhateni-api',
          database: 'connected',
          environment: 'development',
          timestamp: '2026-12-13T00:00:00.000Z'
        });
      }
      if (
        url.startsWith(`${API_BASE_URL}/api/v1/categories`) ||
        url.startsWith(`${API_BASE_URL}/api/v1/products`) ||
        url.startsWith(`${API_BASE_URL}/api/v1/inventory`)
      ) {
        return jsonResponse({
          status: 'ok',
          data: { items: [], pagination: { page: 1, limit: 20, total: 0, total_pages: 0 } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const { session } = renderApp();

    const emailInput = await screen.findByLabelText(/email address/i);
    const passwordInput = screen.getByLabelText(/password/i);
    expect(emailInput.className).toContain('focus-visible:outline');
    expect(passwordInput.className).toContain('focus-visible:outline');

    await user.type(emailInput, 'admin@example.com');
    await user.type(passwordInput, 'StrongPassword123!');
    await user.keyboard('{Enter}');

    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    const statusRegion = screen.getByRole('region', { name: /system status/i });
    expect(await within(statusRegion).findByText('Reachable')).toBeInTheDocument();
    expect(within(statusRegion).getByText('Connected')).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Asha Admin')).toBeInTheDocument();
    expect(within(header).getByText('admin')).toBeInTheDocument();
    expect(session.getAccessToken()).toBe('secret-admin-jwt');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await user.click(screen.getByRole('link', { name: 'Products' }));
    expect(await screen.findByRole('heading', { name: 'Products' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Stock' }));
    expect(await screen.findByRole('heading', { name: 'Stock' })).toBeInTheDocument();
  });

  it('rejects customer logins, logs the server session out, and keeps protected pages blocked', async () => {
    const user = userEvent.setup();
    let logoutCalled = false;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse(
          { status: 'error', error: { code: 'UNAUTHORIZED', message: 'No session' } },
          401
        );
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        return jsonResponse({
          status: 'ok',
          data: {
            accessToken: 'customer-jwt',
            tokenType: 'Bearer',
            expiresIn: 900,
            user: {
              id: 'u-cust-1',
              name: 'Ram Customer',
              email: 'customer@example.com',
              role: 'customer',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/logout`) {
        logoutCalled = true;
        return jsonResponse({ status: 'ok', data: { message: 'Logged out' } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { session } = renderApp();

    await user.type(await screen.findByLabelText(/email address/i), 'customer@example.com');
    await user.type(screen.getByLabelText(/password/i), 'CustomerPass123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/only admin and staff accounts/i);
    expect(logoutCalled).toBe(true);
    expect(session.getAccessToken()).toBeNull();
    expect(screen.queryByRole('heading', { name: /operations overview/i })).not.toBeInTheDocument();
  });

  it('restores staff session on reload under React StrictMode with only one refresh call', async () => {
    let refreshCount = 0;
    let meCount = 0;

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        refreshCount += 1;
        return jsonResponse({
          status: 'ok',
          data: { accessToken: 'restored-staff-jwt', tokenType: 'Bearer', expiresIn: 900 }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        meCount += 1;
        expect(options.headers.get('Authorization')).toBe('Bearer restored-staff-jwt');
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u-staff-1',
              name: 'Sita Staff',
              email: 'staff@example.com',
              role: 'staff',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Sita Staff')).toBeInTheDocument();
    expect(within(header).getByText('staff')).toBeInTheDocument();
    expect(refreshCount).toBe(1);
    expect(meCount).toBe(1);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('coalesces concurrent 401 responses into a single refresh and retries each request once', async () => {
    let refreshCount = 0;
    let currentValidToken = 'fresh-token';
    const session = createAuthSession({ apiBaseUrl: API_BASE_URL });

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        return jsonResponse({
          status: 'ok',
          data: {
            accessToken: 'stale-token',
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        refreshCount += 1;
        await Promise.resolve();
        currentValidToken = 'fresh-token';
        return jsonResponse({ status: 'ok', data: { accessToken: 'fresh-token' } });
      }
      if (url.startsWith(`${API_BASE_URL}/api/v1/items`)) {
        const authHeader = options.headers?.get('Authorization');
        if (authHeader !== `Bearer ${currentValidToken}`) {
          return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
        }
        return jsonResponse({ status: 'ok', url });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await session.login({ email: 'a@example.com', password: 'Password123!' });

    const [r1, r2, r3] = await Promise.all([
      session.apiFetch('/api/v1/items?page=1'),
      session.apiFetch('/api/v1/items?page=2'),
      session.apiFetch('/api/v1/items?page=3')
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(refreshCount).toBe(1);
  });

  it('never triggers refresh on 401 from /auth/login or /auth/refresh, and logs out on refresh 401 reuse', async () => {
    const user = userEvent.setup();
    let refreshCalls = 0;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        refreshCalls += 1;
        return jsonResponse(
          {
            status: 'error',
            error: { code: 'UNAUTHORIZED', message: 'Invalid or expired refresh token' }
          },
          401
        );
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        return jsonResponse(
          {
            status: 'error',
            error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }
          },
          401
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { session } = renderApp();

    await user.type(await screen.findByLabelText(/email address/i), 'admin@example.com');
    await user.type(screen.getByLabelText(/password/i), 'WrongPassword!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    // Only the initial mount restore called /auth/refresh once; login 401 must not trigger /auth/refresh.
    expect(refreshCalls).toBe(1);

    await expect(
      session.apiFetch('/api/v1/auth/refresh', { method: 'POST' })
    ).resolves.toMatchObject({
      status: 401
    });
    expect(refreshCalls).toBe(2);
  });

  it('logs out cleanly when a protected request hits 401 and refresh fails due to token reuse', async () => {
    let tokenVersion = 1;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        if (tokenVersion === 1) {
          tokenVersion = 2;
          return jsonResponse({ status: 'ok', data: { accessToken: 'token-1' } });
        }
        return jsonResponse(
          { status: 'error', error: { code: 'UNAUTHORIZED', message: 'Refresh token reused' } },
          401
        );
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    expect(await screen.findByRole('alert')).toHaveTextContent(/session expired or was revoked/i);
    expect(screen.getByRole('heading', { name: /store back office/i })).toBeInTheDocument();
  });

  it('shows clear messages for 429 rate limits and server down, and does not treat 5xx/network errors as logout', async () => {
    const user = userEvent.setup();
    let mode = '429';

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        if (mode === '429') {
          return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
        }
        return new Response('Internal Server Error', { status: 500 });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        if (mode === '429') {
          return jsonResponse(
            {
              status: 'error',
              error: {
                code: 'RATE_LIMIT_EXCEEDED',
                message: 'Too many requests. Please try again later.'
              }
            },
            429
          );
        }
        if (mode === 'network-down') {
          throw new TypeError('Failed to fetch');
        }
        return jsonResponse({
          status: 'ok',
          data: {
            accessToken: 'admin-jwt',
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse(
          {
            status: 'error',
            error: { code: 'DATABASE_UNAVAILABLE', message: 'Database connection unavailable' }
          },
          503
        );
      }
      if (url === `${API_BASE_URL}/api/v1/protected-data`) {
        return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { session } = renderApp();

    await user.type(await screen.findByLabelText(/email address/i), 'a@example.com');
    await user.type(screen.getByLabelText(/password/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i);

    mode = 'network-down';
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/unable to reach the api server/i);

    mode = 'ok';
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    const statusRegion = screen.getByRole('region', { name: /system status/i });
    expect(await within(statusRegion).findAllByText('Unavailable')).toHaveLength(2);
    expect(screen.getByText(/database connection unavailable/i)).toBeInTheDocument();

    // If a protected call hits 401 and refresh returns 500, user stays logged in (not logged out).
    await expect(session.apiFetch('/api/v1/protected-data')).rejects.toThrow(/HTTP 500/);
    expect(session.getState().status).toBe('authenticated');
    expect(screen.getByRole('heading', { name: /operations overview/i })).toBeInTheDocument();
  });

  it('uses the same cross-tab lock for login, refresh, and logout, and prevents an in-flight refresh finishing after logout from restoring the session', async () => {
    const refreshDeferred = deferred();
    let refreshAttempt = 0;

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        refreshAttempt += 1;
        if (refreshAttempt === 1) {
          return jsonResponse({ status: 'ok', data: { accessToken: 'initial-token' } });
        }
        return refreshDeferred.promise;
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/health` || url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/logout`) {
        return jsonResponse({ status: 'ok', data: { message: 'Logged out' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        return jsonResponse({
          status: 'ok',
          data: {
            accessToken: 'login-token',
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { session } = renderApp();
    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();

    // Start a slow refresh/restore, then trigger logout before it resolves.
    const pendingRestore = session.restoreSession({ force: true });
    const pendingLogout = session.logout();

    await act(async () => {
      refreshDeferred.resolve(
        jsonResponse({ status: 'ok', data: { accessToken: 'late-refresh-token' } })
      );
      await Promise.all([pendingRestore, pendingLogout]);
    });

    expect(session.getState().status).toBe('unauthenticated');
    expect(session.getAccessToken()).toBeNull();
    expect(await screen.findByRole('heading', { name: /store back office/i })).toBeInTheDocument();

    // Also verify login acquires the exact same lock name.
    await act(async () => {
      await session.login({ email: 'a@example.com', password: 'Password123!' });
    });

    const lockNames = lockRequestSpy.mock.calls.map(([name]) => name);
    expect(lockNames.length).toBeGreaterThanOrEqual(4);
    expect(new Set(lockNames)).toEqual(new Set(['bhatbhateni_auth_refresh']));
  });

  it('sends only non-token events over BroadcastChannel and reloads /auth/me to re-check role when another tab signs in', async () => {
    let activeServerUser = {
      id: 'u-admin',
      name: 'Alice Admin',
      email: 'alice@example.com',
      role: 'admin',
      is_active: true
    };
    let activeToken = 'token-alice';
    const sentMessages = [];

    const OriginalMock = MockBroadcastChannel;
    globalThis.BroadcastChannel = class SpyBroadcastChannel extends OriginalMock {
      postMessage(message) {
        sentMessages.push(message);
        super.postMessage(message);
      }
    };

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: activeToken } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({ status: 'ok', data: { user: activeServerUser } });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/login`) {
        return jsonResponse({
          status: 'ok',
          data: { accessToken: activeToken, user: activeServerUser }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/logout`) {
        return jsonResponse({ status: 'ok', data: { message: 'Logged out' } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { session } = renderApp();
    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText('Alice Admin')).toBeInTheDocument();

    // Simulate another browser tab signing in as a staff user.
    const otherTabSession = createAuthSession({ apiBaseUrl: API_BASE_URL });
    const detachOther = otherTabSession.attachBroadcastChannel();
    activeServerUser = {
      id: 'u-staff',
      name: 'Bikash Staff',
      email: 'bikash@example.com',
      role: 'staff',
      is_active: true
    };
    activeToken = 'token-bikash';

    await act(async () => {
      await otherTabSession.login({ email: 'bikash@example.com', password: 'Password123!' });
    });

    await screen.findAllByText('Bikash Staff');
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Bikash Staff')).toBeInTheDocument();
    expect(within(header).getByText('staff')).toBeInTheDocument();
    expect(sentMessages).toEqual([{ type: 'logged_in' }]);
    expect(JSON.stringify(sentMessages)).not.toContain('token-bikash');

    // Simulate another tab sending logged_in while cookie belongs to a customer -> must deny & keep blocked.
    const peerChannel = new globalThis.BroadcastChannel('bhatbhateni_auth');
    activeServerUser = {
      id: 'u-cust',
      name: 'Customer User',
      email: 'cust@example.com',
      role: 'customer',
      is_active: true
    };
    activeToken = 'token-cust';

    await act(async () => {
      peerChannel.postMessage({ type: 'logged_in' });
      await Promise.resolve();
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/only admin and staff accounts/i);
    expect(session.getState().status).toBe('unauthenticated');
    expect(screen.queryByRole('heading', { name: /operations overview/i })).not.toBeInTheDocument();

    peerChannel.close();
    detachOther();
  });

  it('warns explicitly when logout fails because the server is unreachable instead of claiming logout succeeded', async () => {
    const user = userEvent.setup();

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({ status: 'ok', database: 'connected' });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/logout`) {
        throw new TypeError('Failed to fetch');
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    expect(
      await screen.findByRole('heading', { name: /operations overview/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /log out/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/unable to reach the server to complete logout/i);
    expect(alert).toHaveTextContent(/not been logged out on the server/i);
  });

  it('supports mobile menu toggle, closes on route selection or Escape, and returns focus to Menu button', async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 360 });
    window.dispatchEvent(new Event('resize'));

    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'admin-jwt' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/health`) {
        return jsonResponse({
          status: 'ok',
          database: 'connected',
          timestamp: '2026-12-13T10:15:30.000Z'
        });
      }
      if (
        url.startsWith(`${API_BASE_URL}/api/v1/categories`) ||
        url.startsWith(`${API_BASE_URL}/api/v1/products`) ||
        url.startsWith(`${API_BASE_URL}/api/v1/inventory`)
      ) {
        return jsonResponse({
          status: 'ok',
          data: { items: [], pagination: { page: 1, limit: 20, total: 0, total_pages: 0 } }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    const menuButton = await screen.findByRole('button', { name: 'Menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /log out/i })).toBeVisible();

    // Home shows System status without repeating user identity in main, plus links to Products & Stock.
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { name: 'System status' })).toBeInTheDocument();
    expect(within(main).queryByText('a@example.com')).not.toBeInTheDocument();
    expect(within(main).getByRole('link', { name: /open products/i })).toHaveAttribute(
      'href',
      '/products'
    );
    expect(within(main).getByRole('link', { name: /open stock/i })).toHaveAttribute(
      'href',
      '/stock'
    );

    // Open mobile menu, navigate to Products -> drawer closes and focus returns to Menu button.
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    const drawer = screen.getByRole('dialog', { name: /mobile navigation/i });
    await user.click(within(drawer).getByRole('link', { name: 'Products' }));

    expect(await screen.findByRole('heading', { name: 'Products' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'No products yet' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /mobile navigation/i })).not.toBeInTheDocument();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton).toHaveFocus();

    // Open mobile menu again and press Escape -> drawer closes and focus returns to Menu button.
    await user.click(menuButton);
    expect(screen.getByRole('dialog', { name: /mobile navigation/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: /mobile navigation/i })).not.toBeInTheDocument();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton).toHaveFocus();
  });

  it('falls back to an in-tab lock when navigator.locks is absent and logs out if a retried request still returns 401', async () => {
    delete globalThis.navigator.locks;

    const session = createAuthSession({ apiBaseUrl: API_BASE_URL });
    globalThis.fetch = vi.fn(async (url) => {
      if (url === `${API_BASE_URL}/api/v1/auth/refresh`) {
        return jsonResponse({ status: 'ok', data: { accessToken: 'next-token' } });
      }
      if (url === `${API_BASE_URL}/api/v1/auth/me`) {
        return jsonResponse({
          status: 'ok',
          data: {
            user: {
              id: 'u1',
              name: 'Admin',
              email: 'a@example.com',
              role: 'admin',
              is_active: true
            }
          }
        });
      }
      if (url === `${API_BASE_URL}/api/v1/protected-resource`) {
        return jsonResponse({ status: 'error', error: { code: 'UNAUTHORIZED' } }, 401);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await session.restoreSession();
    expect(session.getState().status).toBe('authenticated');

    const res = await session.apiFetch('/api/v1/protected-resource');
    expect(res.status).toBe(401);
    expect(session.getState().status).toBe('unauthenticated');
    expect(session.getAccessToken()).toBeNull();
  });
});
