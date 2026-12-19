import { AppError } from '../../utils/AppError.js';
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from './auth.cookies.js';
import { loginUser, logoutSession, refreshSession, registerCustomer } from './auth.service.js';

function resolveRefreshRequest(req) {
  const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME];
  const hasCookie = typeof cookieToken === 'string' && cookieToken.length > 0;
  const hasBodyField =
    req.body !== undefined &&
    req.body !== null &&
    Object.prototype.hasOwnProperty.call(req.body, 'refresh_token');
  const bodyToken = req.body?.refresh_token;
  const hasBodyToken = typeof bodyToken === 'string' && bodyToken.length > 0;

  if (hasCookie && hasBodyField) {
    throw new AppError(
      400,
      'AMBIGUOUS_REFRESH_TOKEN',
      'Send refresh token either as a cookie or in the request body, not both'
    );
  }

  if (!hasCookie && hasBodyToken) {
    return { clientType: 'mobile', rawToken: bodyToken };
  }

  return { clientType: 'web', rawToken: cookieToken };
}

export async function register(req, res) {
  const user = await registerCustomer(req.body);

  return res.status(201).json({
    status: 'ok',
    data: {
      user
    }
  });
}

export async function login(req, res) {
  res.set('Cache-Control', 'no-store');

  const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME];
  const hasCookie = typeof cookieToken === 'string' && cookieToken.length > 0;
  if (req.body.client_type === 'mobile' && hasCookie) {
    throw new AppError(
      400,
      'AMBIGUOUS_CLIENT_MODE',
      'Cannot use client_type mobile while sending a refresh cookie'
    );
  }

  const { refreshToken, refreshExpiresAt, refreshMaxAgeMs, clientType, ...publicData } =
    await loginUser(req.body);

  if (clientType === 'mobile') {
    return res.status(200).json({
      status: 'ok',
      data: {
        ...publicData,
        refresh_token: refreshToken,
        refresh_expires_at: refreshExpiresAt.toISOString()
      }
    });
  }

  setRefreshCookie(res, refreshToken, refreshMaxAgeMs);

  return res.status(200).json({
    status: 'ok',
    data: publicData
  });
}

export async function refresh(req, res) {
  res.set('Cache-Control', 'no-store');

  const { clientType, rawToken } = resolveRefreshRequest(req);

  try {
    const result = await refreshSession(rawToken, clientType);

    if (clientType === 'mobile') {
      return res.status(200).json({
        status: 'ok',
        data: {
          ...result.payload,
          refresh_token: result.refreshToken,
          refresh_expires_at: result.refreshExpiresAt.toISOString()
        }
      });
    }

    setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);

    return res.status(200).json({
      status: 'ok',
      data: result.payload
    });
  } catch (error) {
    if (clientType === 'web' && error instanceof AppError && error.statusCode === 401) {
      clearRefreshCookie(res);
    }
    throw error;
  }
}

export async function logout(req, res) {
  const { clientType, rawToken } = resolveRefreshRequest(req);

  await logoutSession(rawToken, clientType);

  if (clientType === 'web') {
    clearRefreshCookie(res);
  }

  return res.status(200).json({
    status: 'ok',
    data: {
      message: 'Logged out'
    }
  });
}

export function me(req, res) {
  return res.status(200).json({
    status: 'ok',
    data: {
      user: req.user.toJSON()
    }
  });
}
