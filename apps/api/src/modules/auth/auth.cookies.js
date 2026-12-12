import { env } from '../../config/env.js';

export const REFRESH_COOKIE_NAME = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function getRefreshCookieOptions(maxAgeMs, nodeEnv = env.NODE_ENV) {
  const base = {
    httpOnly: true,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    secure: nodeEnv === 'production'
  };

  if (maxAgeMs !== undefined) {
    return { ...base, maxAge: maxAgeMs };
  }

  return base;
}

export function setRefreshCookie(res, rawToken, maxAgeMs) {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, getRefreshCookieOptions(maxAgeMs));
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
}
