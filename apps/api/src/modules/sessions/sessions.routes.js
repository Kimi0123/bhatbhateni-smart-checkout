import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validateBody, validateParams } from '../../middleware/validate.js';
import {
  cancelSessionHandler,
  getCurrentSessionHandler,
  scanSessionItemHandler,
  startOrResumeSessionHandler
} from './sessions.controller.js';
import { createScanRateLimiter } from './sessions.rateLimiters.js';
import {
  emptySessionBodySchema,
  scanBodySchema,
  sessionIdParamSchema
} from './sessions.schemas.js';

export function createSessionsRouter(options = {}) {
  const router = Router();
  const scanRateLimiter = createScanRateLimiter(options.scanRateLimit);

  router.use(authenticate, authorize('customer'));

  router.post('/', validateBody(emptySessionBodySchema), startOrResumeSessionHandler);
  router.get('/current', getCurrentSessionHandler);
  router.post(
    '/:id/cancel',
    validateParams(sessionIdParamSchema),
    validateBody(emptySessionBodySchema),
    cancelSessionHandler
  );
  router.post(
    '/:id/scan',
    scanRateLimiter,
    validateParams(sessionIdParamSchema),
    validateBody(scanBodySchema),
    scanSessionItemHandler
  );

  return router;
}
