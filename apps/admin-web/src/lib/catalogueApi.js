import { ApiError } from './authSession.js';

export const UNKNOWN_SAVE_NETWORK_MESSAGE =
  'Connection lost while saving. Whether the save succeeded is unknown—please check the list before trying again.';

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

export function mapCatalogueApiError(error, { isSave = false } = {}) {
  if (error?.isNetworkError) {
    return {
      isNetworkError: true,
      fieldErrors: {},
      formError: isSave
        ? UNKNOWN_SAVE_NETWORK_MESSAGE
        : error.message || 'Unable to reach the API server.'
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
      const uiPath = issue.path === 'price_paisa' ? 'price' : issue.path;
      if (!fieldErrors[uiPath]) {
        fieldErrors[uiPath] = issue.message;
      }
    }
  } else if (code === 'CATEGORY_ALREADY_EXISTS') {
    fieldErrors.name = message;
  } else if (code === 'SKU_ALREADY_EXISTS') {
    fieldErrors.sku = message;
  } else if (code === 'CODE_ALREADY_EXISTS') {
    fieldErrors.codes = message;
  } else if (code === 'CATEGORY_NOT_FOUND') {
    fieldErrors.category_id = message;
  }

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  return {
    isNetworkError: false,
    fieldErrors,
    formError: hasFieldErrors ? '' : message
  };
}

export async function listCategories(
  apiFetch,
  { page = 1, limit = 20, search = '', includeInactive = false } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (search) {
    params.set('search', search);
  }
  if (includeInactive) {
    params.set('include_inactive', 'true');
  }

  return requestJson(apiFetch, `/api/v1/categories?${params.toString()}`, {
    method: 'GET',
    signal
  });
}

export async function listAllCategories(
  apiFetch,
  { includeInactive = false } = {},
  { signal } = {}
) {
  const allItems = [];

  for (let page = 1; ; page += 1) {
    const data = await listCategories(apiFetch, { page, limit: 100, includeInactive }, { signal });
    const items = data?.items || [];
    allItems.push(...items);
    const totalPages = data?.pagination?.total_pages ?? 1;
    if (page >= totalPages) {
      break;
    }
  }

  return allItems;
}

export async function createCategory(apiFetch, { name, is_active }) {
  const body = { name };
  if (is_active !== undefined) {
    body.is_active = is_active;
  }

  const data = await requestJson(apiFetch, '/api/v1/categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  return data?.category;
}

export async function updateCategory(apiFetch, id, updates) {
  const data = await requestJson(apiFetch, `/api/v1/categories/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates)
  });

  return data?.category;
}

export async function listProducts(
  apiFetch,
  { page = 1, limit = 20, search = '', categoryId = '', includeInactive = false } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (search) {
    params.set('search', search);
  }
  if (categoryId) {
    params.set('category_id', categoryId);
  }
  if (includeInactive) {
    params.set('include_inactive', 'true');
  }

  return requestJson(apiFetch, `/api/v1/products?${params.toString()}`, {
    method: 'GET',
    signal
  });
}

export async function getProduct(apiFetch, id, { signal } = {}) {
  const data = await requestJson(apiFetch, `/api/v1/products/${id}`, {
    method: 'GET',
    signal
  });

  return data?.product;
}

export async function createProduct(apiFetch, payload) {
  const data = await requestJson(apiFetch, '/api/v1/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  return data?.product;
}

export async function updateProduct(apiFetch, id, updates) {
  const data = await requestJson(apiFetch, `/api/v1/products/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates)
  });

  return data?.product;
}
