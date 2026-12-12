import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import {
  createProductHandler,
  getProductByCodeHandler,
  getProductByIdHandler,
  getProductsHandler,
  updateProductHandler
} from './catalogue.controller.js';
import {
  codeParamSchema,
  createProductSchema,
  idParamSchema,
  listProductsQuerySchema,
  updateProductSchema
} from './catalogue.schemas.js';

export function createProductsRouter() {
  const router = Router();

  router.get('/', optionalAuthenticate, validateQuery(listProductsQuerySchema), getProductsHandler);
  router.get(
    '/code/:code',
    optionalAuthenticate,
    validateParams(codeParamSchema),
    getProductByCodeHandler
  );
  router.get('/:id', optionalAuthenticate, validateParams(idParamSchema), getProductByIdHandler);

  router.post(
    '/',
    authenticate,
    authorize('admin'),
    validateBody(createProductSchema),
    createProductHandler
  );
  router.patch(
    '/:id',
    authenticate,
    authorize('admin'),
    validateParams(idParamSchema),
    validateBody(updateProductSchema),
    updateProductHandler
  );

  return router;
}
