import rateLimit from 'express-rate-limit';
import { AppError } from '../../utils/AppError.js';

// All auth rate-limit rules live here. Note: default MemoryStore is per-IP and resets on restart.
export const AUTH_RATE_LIMITS = Object.freeze({
  register: {
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: false
  },
  login: {
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true
  }
});

function createAuthRateLimiter(config, overrides = {}) {
  return rateLimit({
    windowMs: overrides.windowMs ?? config.windowMs,
    limit: overrides.limit ?? config.limit,
    skipSuccessfulRequests:
      overrides.skipSuccessfulRequests ?? config.skipSuccessfulRequests ?? false,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please try again later.'));
    }
  });
}

export function createRegisterRateLimiter(overrides) {
  return createAuthRateLimiter(AUTH_RATE_LIMITS.register, overrides);
}

export function createLoginRateLimiter(overrides) {
  return createAuthRateLimiter(AUTH_RATE_LIMITS.login, overrides);
}
