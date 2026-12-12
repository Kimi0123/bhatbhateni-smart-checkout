import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import {
  createCategoryHandler,
  getCategoriesHandler,
  getCategoryByIdHandler,
  updateCategoryHandler
} from './catalogue.controller.js';
import {
  createCategorySchema,
  idParamSchema,
  listCategoriesQuerySchema,
  updateCategorySchema
} from './catalogue.schemas.js';

export function createCategoriesRouter() {
  const router = Router();

  router.get(
    '/',
    optionalAuthenticate,
    validateQuery(listCategoriesQuerySchema),
    getCategoriesHandler
  );
  router.get('/:id', optionalAuthenticate, validateParams(idParamSchema), getCategoryByIdHandler);

  router.post(
    '/',
    authenticate,
    authorize('admin'),
    validateBody(createCategorySchema),
    createCategoryHandler
  );
  router.patch(
    '/:id',
    authenticate,
    authorize('admin'),
    validateParams(idParamSchema),
    validateBody(updateCategorySchema),
    updateCategoryHandler
  );

  return router;
}
