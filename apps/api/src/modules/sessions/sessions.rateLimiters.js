import rateLimit from 'express-rate-limit';
import { AppError } from '../../utils/AppError.js';

// Per-customer scan rate limit. Note: default MemoryStore is per process and resets on restart.
export const SCAN_RATE_LIMIT = Object.freeze({
  windowMs: 60 * 1000,
  limit: 120
});

export function createScanRateLimiter(overrides = {}) {
  return rateLimit({
    windowMs: overrides.windowMs ?? SCAN_RATE_LIMIT.windowMs,
    limit: overrides.limit ?? SCAN_RATE_LIMIT.limit,
    keyGenerator: (req) => req.user.id,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please try again later.'));
    }
  });
}
