const ALLOWED_ROLES = new Set(['admin', 'staff']);
const AUTH_LOCK_NAME = 'bhatbhateni_auth_refresh';
const BROADCAST_CHANNEL_NAME = 'bhatbhateni_auth';
const NO_REFRESH_PATHS = ['/api/v1/auth/login', '/api/v1/auth/refresh'];

export function isAllowedAdminRole(role) {
  return ALLOWED_ROLES.has(role);
}

export function normalizeApiBaseUrl(rawUrl) {
  return (rawUrl || '').replace(/\/+$/, '');
}

function getRequestPath(path) {
  const withoutQuery = path.split('?')[0];
  try {
    if (withoutQuery.startsWith('http://') || withoutQuery.startsWith('https://')) {
      return new URL(withoutQuery).pathname;
    }
  } catch {
    return withoutQuery;
  }
  return withoutQuery;
}

function shouldSkipRefresh(path) {
  const pathname = getRequestPath(path);
  return NO_REFRESH_PATHS.some((noRefreshPath) => pathname.endsWith(noRefreshPath));
}

export class ApiError extends Error {
  constructor(
    message,
    { status = 0, code = 'UNKNOWN_ERROR', data = null, isNetworkError = false } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.isNetworkError = isNetworkError;
  }
}

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function createAuthSession(options = {}) {
  const getBaseUrl = () =>
    normalizeApiBaseUrl(
      options.apiBaseUrl !== undefined ? options.apiBaseUrl : import.meta.env.VITE_API_BASE_URL
    );

  let accessToken = null;
  let authEpoch = 0;
  let inFlightRefresh = null;
  let inFlightRestore = null;
  let fallbackLockChain = Promise.resolve();
  let broadcastChannel = null;

  let state = {
    status: 'loading', // 'loading' | 'authenticated' | 'unauthenticated' | 'error'
    user: null,
    notice: null
  };

  const listeners = new Set();

  function notify() {
    const snapshot = { ...state };
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  function setState(patch) {
    state = { ...state, ...patch };
    notify();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getState() {
    return { ...state };
  }

  function getAccessToken() {
    return accessToken;
  }

  async function withAuthLock(fn) {
    const locks = globalThis.navigator?.locks;
    if (locks && typeof locks.request === 'function') {
      return locks.request(AUTH_LOCK_NAME, () => fn());
    }
    const nextRun = fallbackLockChain.then(() => fn());
    fallbackLockChain = nextRun.catch(() => {});
    return nextRun;
  }

  function postBroadcastEvent(type) {
    if (!broadcastChannel) {
      return;
    }
    try {
      // Never send tokens across BroadcastChannel; only high-level session events.
      broadcastChannel.postMessage({ type });
    } catch {
      // Ignore closed/unsupported channel errors.
    }
  }

  async function rawFetch(path, fetchOptions = {}) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      throw new ApiError('VITE_API_BASE_URL is not configured.', {
        status: 0,
        code: 'CONFIG_ERROR',
        isNetworkError: true
      });
    }

    const url =
      path.startsWith('http://') || path.startsWith('https://') ? path : `${baseUrl}${path}`;
    try {
      return await globalThis.fetch(url, {
        credentials: 'include',
        ...fetchOptions
      });
    } catch {
      throw new ApiError(
        'Unable to reach the API server. Please check your connection and try again.',
        {
          status: 0,
          code: 'NETWORK_ERROR',
          isNetworkError: true
        }
      );
    }
  }

  async function refreshAccessToken() {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }

    const startEpoch = authEpoch;

    inFlightRefresh = (async () => {
      return withAuthLock(async () => {
        if (authEpoch !== startEpoch) {
          throw new ApiError('Session ended.', { status: 401, code: 'SESSION_ENDED' });
        }

        const response = await rawFetch('/api/v1/auth/refresh', {
          method: 'POST'
        });
        const payload = await parseJsonSafe(response);

        if (authEpoch !== startEpoch) {
          throw new ApiError('Session ended.', { status: 401, code: 'SESSION_ENDED' });
        }

        if (!response.ok) {
          if (response.status === 401) {
            accessToken = null;
            authEpoch += 1;
            const wasAuthenticated = state.status === 'authenticated';
            setState({
              status: 'unauthenticated',
              user: null,
              notice: wasAuthenticated
                ? {
                    type: 'error',
                    message: 'Your session expired or was revoked. Please sign in again.'
                  }
                : state.notice
            });
          }

          throw new ApiError(
            payload?.error?.message || `Session refresh failed (HTTP ${response.status}).`,
            {
              status: response.status,
              code: payload?.error?.code || 'REFRESH_FAILED',
              data: payload
            }
          );
        }

        const nextToken = payload?.data?.accessToken;
        if (!nextToken) {
          throw new ApiError('Invalid refresh response from server.', {
            status: 500,
            code: 'INVALID_RESPONSE',
            data: payload
          });
        }

        accessToken = nextToken;
        return nextToken;
      });
    })().finally(() => {
      inFlightRefresh = null;
    });

    return inFlightRefresh;
  }

  async function apiFetch(path, fetchOptions = {}) {
    const startEpoch = authEpoch;
    const headers = new Headers(fetchOptions.headers || {});
    if (accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }

    let response = await rawFetch(path, {
      ...fetchOptions,
      headers
    });

    if (authEpoch !== startEpoch) {
      throw new ApiError('Session ended.', { status: 401, code: 'SESSION_ENDED' });
    }

    if (response.status !== 401 || shouldSkipRefresh(path)) {
      return response;
    }

    let nextToken;
    try {
      nextToken = await refreshAccessToken();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        return response;
      }
      throw error;
    }

    if (authEpoch !== startEpoch) {
      throw new ApiError('Session ended.', { status: 401, code: 'SESSION_ENDED' });
    }

    const retryHeaders = new Headers(fetchOptions.headers || {});
    retryHeaders.set('Authorization', `Bearer ${nextToken}`);

    response = await rawFetch(path, {
      ...fetchOptions,
      headers: retryHeaders
    });

    if (authEpoch !== startEpoch) {
      throw new ApiError('Session ended.', { status: 401, code: 'SESSION_ENDED' });
    }

    if (response.status === 401) {
      accessToken = null;
      authEpoch += 1;
      setState({
        status: 'unauthenticated',
        user: null,
        notice: {
          type: 'error',
          message: 'Your session expired or is no longer active. Please sign in again.'
        }
      });
    }

    return response;
  }

  async function fetchCurrentUser(tokenOverride) {
    const headers = new Headers();
    const tokenToUse = tokenOverride || accessToken;
    if (tokenToUse) {
      headers.set('Authorization', `Bearer ${tokenToUse}`);
    }

    const response = await apiFetch('/api/v1/auth/me', {
      method: 'GET',
      headers
    });
    const payload = await parseJsonSafe(response);

    if (!response.ok) {
      throw new ApiError(
        payload?.error?.message || `Failed to load user profile (HTTP ${response.status}).`,
        {
          status: response.status,
          code: payload?.error?.code || 'ME_FAILED',
          data: payload
        }
      );
    }

    const user = payload?.data?.user;
    if (!user) {
      throw new ApiError('Invalid user profile response from server.', {
        status: 500,
        code: 'INVALID_RESPONSE',
        data: payload
      });
    }

    return user;
  }

  async function serverLogoutRequest() {
    const response = await rawFetch('/api/v1/auth/logout', {
      method: 'POST'
    });
    const payload = await parseJsonSafe(response);
    if (!response.ok) {
      throw new ApiError(
        payload?.error?.message || `Server returned HTTP ${response.status} while logging out.`,
        {
          status: response.status,
          code: payload?.error?.code || 'LOGOUT_FAILED',
          data: payload
        }
      );
    }
    return payload;
  }

  async function rejectCustomerSession() {
    try {
      await serverLogoutRequest();
    } catch {
      // Access denial error still takes priority when rejecting customer login.
    }
    accessToken = null;
    authEpoch += 1;
    setState({
      status: 'unauthenticated',
      user: null,
      notice: null
    });
  }

  async function restoreSession({ force = false } = {}) {
    if (inFlightRestore && !force) {
      return inFlightRestore;
    }

    const runRestore = async () => {
      const startEpoch = authEpoch;
      if (state.status !== 'loading') {
        setState({ status: 'loading' });
      }

      try {
        const token = await refreshAccessToken();
        if (authEpoch !== startEpoch) {
          return { status: 'unauthenticated', user: null };
        }

        const user = await fetchCurrentUser(token);
        if (authEpoch !== startEpoch) {
          return { status: 'unauthenticated', user: null };
        }

        if (!isAllowedAdminRole(user.role)) {
          await withAuthLock(() => rejectCustomerSession());
          const deniedMessage =
            'Access denied. Only admin and staff accounts can access the admin portal.';
          setState({
            status: 'unauthenticated',
            user: null,
            notice: { type: 'error', message: deniedMessage }
          });
          return { status: 'unauthenticated', user: null };
        }

        setState({
          status: 'authenticated',
          user,
          notice: null
        });
        return { status: 'authenticated', user };
      } catch (error) {
        if (authEpoch !== startEpoch) {
          return { status: 'unauthenticated', user: null };
        }

        if (error instanceof ApiError && error.status === 401) {
          accessToken = null;
          setState({
            status: 'unauthenticated',
            user: null
          });
          return { status: 'unauthenticated', user: null };
        }

        const errorMessage =
          error instanceof ApiError
            ? error.message
            : 'Unable to reach the API server to verify your session.';
        setState({
          status: 'error',
          user: null,
          notice: { type: 'error', message: errorMessage }
        });
        return { status: 'error', user: null, error: errorMessage };
      }
    };

    const promise = runRestore().finally(() => {
      if (inFlightRestore === promise) {
        inFlightRestore = null;
      }
    });
    inFlightRestore = promise;
    return promise;
  }

  async function login({ email, password }) {
    return withAuthLock(async () => {
      const loginEpoch = ++authEpoch;

      const response = await rawFetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const payload = await parseJsonSafe(response);

      if (authEpoch !== loginEpoch) {
        throw new ApiError('Login cancelled because session changed.', {
          status: 401,
          code: 'SESSION_ENDED'
        });
      }

      if (!response.ok) {
        if (response.status === 401) {
          throw new ApiError('Invalid email or password.', {
            status: 401,
            code: payload?.error?.code || 'INVALID_CREDENTIALS',
            data: payload
          });
        }
        if (response.status === 429) {
          throw new ApiError(
            payload?.error?.message || 'Too many login attempts. Please wait and try again.',
            {
              status: 429,
              code: payload?.error?.code || 'RATE_LIMIT_EXCEEDED',
              data: payload
            }
          );
        }
        throw new ApiError(payload?.error?.message || `Sign-in failed (HTTP ${response.status}).`, {
          status: response.status,
          code: payload?.error?.code || 'LOGIN_FAILED',
          data: payload
        });
      }

      const token = payload?.data?.accessToken;
      const user = payload?.data?.user;
      if (!token || !user) {
        throw new ApiError('Invalid login response from server.', {
          status: 500,
          code: 'INVALID_RESPONSE',
          data: payload
        });
      }

      if (!isAllowedAdminRole(user.role)) {
        await rejectCustomerSession();
        throw new ApiError(
          'Access denied. Only admin and staff accounts can access the admin portal.',
          {
            status: 403,
            code: 'ROLE_NOT_ALLOWED'
          }
        );
      }

      accessToken = token;
      setState({
        status: 'authenticated',
        user,
        notice: null
      });
      postBroadcastEvent('logged_in');
      return user;
    });
  }

  async function logout() {
    authEpoch += 1;
    accessToken = null;
    inFlightRestore = null;

    setState({
      status: 'unauthenticated',
      user: null,
      notice: null
    });

    return withAuthLock(async () => {
      try {
        await serverLogoutRequest();
        postBroadcastEvent('logged_out');
        setState({
          status: 'unauthenticated',
          user: null,
          notice: null
        });
        return { ok: true };
      } catch (error) {
        const detail =
          error instanceof ApiError && !error.isNetworkError && error.status >= 500
            ? `The server returned HTTP ${error.status} during logout.`
            : 'Unable to reach the server to complete logout.';
        const warningMessage = `${detail} Your local view was cleared, but you have not been logged out on the server.`;
        setState({
          status: 'unauthenticated',
          user: null,
          notice: {
            type: 'warning',
            message: warningMessage
          }
        });
        return { ok: false, error: warningMessage };
      }
    });
  }

  function clearNotice() {
    if (state.notice) {
      setState({ notice: null });
    }
  }

  async function handleBroadcastMessage(event) {
    const eventType = event?.data?.type;
    if (eventType === 'logged_out') {
      authEpoch += 1;
      accessToken = null;
      inFlightRestore = null;
      setState({
        status: 'unauthenticated',
        user: null,
        notice: {
          type: 'info',
          message: 'You were signed out in another tab.'
        }
      });
      return;
    }

    if (eventType === 'logged_in') {
      authEpoch += 1;
      accessToken = null;
      inFlightRestore = null;
      setState({
        status: 'loading',
        user: null,
        notice: null
      });
      await restoreSession({ force: true });
    }
  }

  function attachBroadcastChannel() {
    if (typeof globalThis.BroadcastChannel !== 'function') {
      return () => {};
    }

    const channel = new globalThis.BroadcastChannel(BROADCAST_CHANNEL_NAME);
    broadcastChannel = channel;
    channel.onmessage = (event) => {
      void handleBroadcastMessage(event);
    };

    return () => {
      if (broadcastChannel === channel) {
        broadcastChannel = null;
      }
      channel.onmessage = null;
      channel.close();
    };
  }

  return {
    subscribe,
    getState,
    getAccessToken,
    apiFetch,
    refreshAccessToken,
    restoreSession,
    login,
    logout,
    clearNotice,
    attachBroadcastChannel
  };
}

export const defaultAuthSession = createAuthSession();
