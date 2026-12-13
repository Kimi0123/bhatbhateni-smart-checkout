import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import {
  adjustStockHandler,
  getInventoryByProductHandler,
  getInventoryListHandler,
  getLowStockHandler,
  getMovementsHandler,
  updateReorderLevelHandler
} from './inventory.controller.js';
import {
  adjustStockSchema,
  listInventoryQuerySchema,
  paginationQuerySchema,
  productIdParamSchema,
  updateReorderLevelSchema
} from './inventory.schemas.js';

export function createInventoryRouter() {
  const router = Router();

  router.get(
    '/',
    authenticate,
    authorize('staff', 'admin'),
    validateQuery(listInventoryQuerySchema),
    getInventoryListHandler
  );
  router.get(
    '/low-stock',
    authenticate,
    authorize('staff', 'admin'),
    validateQuery(paginationQuerySchema),
    getLowStockHandler
  );
  router.get(
    '/:productId',
    authenticate,
    authorize('staff', 'admin'),
    validateParams(productIdParamSchema),
    getInventoryByProductHandler
  );
  router.get(
    '/:productId/movements',
    authenticate,
    authorize('staff', 'admin'),
    validateParams(productIdParamSchema),
    validateQuery(paginationQuerySchema),
    getMovementsHandler
  );

  router.patch(
    '/:productId/reorder-level',
    authenticate,
    authorize('admin'),
    validateParams(productIdParamSchema),
    validateBody(updateReorderLevelSchema),
    updateReorderLevelHandler
  );
  router.post(
    '/:productId/adjust',
    authenticate,
    authorize('admin'),
    validateParams(productIdParamSchema),
    validateBody(adjustStockSchema),
    adjustStockHandler
  );

  return router;
}
