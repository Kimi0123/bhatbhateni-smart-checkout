import { ApiError } from './authSession.js';

export const UNKNOWN_ADJUSTMENT_NETWORK_MESSAGE =
  'Connection lost while adjusting stock. Whether the adjustment succeeded is unknown—check current stock before trying again or retry with the same request.';

export const UNKNOWN_REORDER_NETWORK_MESSAGE =
  'Connection lost while saving reorder level. Whether the change succeeded is unknown—please check the stock list before trying again.';

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestJson(apiFetch, path, options = {}) {
  const response = await apiFetch(path, options);
  const payload = await parseJsonSafe(response);

  if (!response.ok) {
    throw new ApiError(payload?.error?.message || `Request failed (HTTP ${response.status}).`, {
      status: response.status,
      code: payload?.error?.code || 'REQUEST_FAILED',
      data: payload
    });
  }

  return payload?.data;
}

export function mapInventoryApiError(error, { action = 'load' } = {}) {
  if (error?.isNetworkError) {
    let message = error.message || 'Unable to reach the API server.';
    if (action === 'adjust') {
      message = UNKNOWN_ADJUSTMENT_NETWORK_MESSAGE;
    } else if (action === 'reorder') {
      message = UNKNOWN_REORDER_NETWORK_MESSAGE;
    }
    return {
      isNetworkError: true,
      fieldErrors: {},
      formError: message
    };
  }

  const apiError = error?.data?.error;
  const code = apiError?.code || error?.code;
  const message = apiError?.message || error?.message || 'Request failed.';
  const fieldErrors = {};

  if (code === 'VALIDATION_ERROR' && Array.isArray(apiError?.details)) {
    for (const issue of apiError.details) {
      if (!issue?.path || !issue?.message) {
        continue;
      }
      if (!fieldErrors[issue.path]) {
        fieldErrors[issue.path] = issue.message;
      }
    }
  } else if (code === 'INSUFFICIENT_STOCK' || code === 'QUANTITY_OUT_OF_RANGE') {
    fieldErrors.change = message;
  }

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  return {
    isNetworkError: false,
    code,
    fieldErrors,
    formError: hasFieldErrors ? '' : message
  };
}

export async function listInventory(
  apiFetch,
  { page = 1, limit = 20, search = '' } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (search) {
    params.set('search', search);
  }

  return requestJson(apiFetch, `/api/v1/inventory?${params.toString()}`, {
    method: 'GET',
    signal
  });
}

export async function listLowStock(apiFetch, { page = 1, limit = 20 } = {}, { signal } = {}) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));

  return requestJson(apiFetch, `/api/v1/inventory/low-stock?${params.toString()}`, {
    method: 'GET',
    signal
  });
}

export async function getInventoryByProduct(apiFetch, productId, { signal } = {}) {
  const data = await requestJson(apiFetch, `/api/v1/inventory/${productId}`, {
    method: 'GET',
    signal
  });

  return data?.inventory;
}

export async function listStockMovements(
  apiFetch,
  productId,
  { page = 1, limit = 20 } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));

  return requestJson(apiFetch, `/api/v1/inventory/${productId}/movements?${params.toString()}`, {
    method: 'GET',
    signal
  });
}

export async function updateReorderLevel(apiFetch, productId, { reorder_level }) {
  const data = await requestJson(apiFetch, `/api/v1/inventory/${productId}/reorder-level`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reorder_level })
  });

  return data?.inventory;
}

export async function adjustStock(apiFetch, productId, { change, reason, note, request_id }) {
  return requestJson(apiFetch, `/api/v1/inventory/${productId}/adjust`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ change, reason, note, request_id })
  });
}
