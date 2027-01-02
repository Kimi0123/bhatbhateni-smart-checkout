import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validateBody, validateParams } from '../../middleware/validate.js';
import {
  cancelSessionHandler,
  getCurrentSessionHandler,
  startOrResumeSessionHandler
} from './sessions.controller.js';
import { emptySessionBodySchema, sessionIdParamSchema } from './sessions.schemas.js';

export function createSessionsRouter() {
  const router = Router();

  router.use(authenticate, authorize('customer'));

  router.post('/', validateBody(emptySessionBodySchema), startOrResumeSessionHandler);
  router.get('/current', getCurrentSessionHandler);
  router.post(
    '/:id/cancel',
    validateParams(sessionIdParamSchema),
    validateBody(emptySessionBodySchema),
    cancelSessionHandler
  );

  return router;
}
