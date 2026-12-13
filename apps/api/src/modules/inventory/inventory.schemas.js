import { z } from 'zod';
import { PAGINATION_DEFAULT_LIMIT, PAGINATION_MAX_LIMIT } from '../catalogue/catalogue.schemas.js';
import { PRODUCT_NAME_MAX_LENGTH } from '../catalogue/product.model.js';
import { INVENTORY_REORDER_LEVEL_MAX } from './inventory.model.js';
import { ADMIN_ADJUSTMENT_REASONS } from './stockMovement.model.js';

export const INVENTORY_CHANGE_MAX_ABS = 1_000_000;
export const INVENTORY_NOTE_MAX_LENGTH = 500;
export const INVENTORY_REQUEST_ID_MAX_LENGTH = 128;

const pageQuerySchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'page must be a positive integer')
  .transform(Number)
  .refine((value) => value >= 1, 'page must be at least 1')
  .optional()
  .default(1);

const limitQuerySchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'limit must be a positive integer')
  .transform(Number)
  .refine(
    (value) => value >= 1 && value <= PAGINATION_MAX_LIMIT,
    `limit must be between 1 and ${PAGINATION_MAX_LIMIT}`
  )
  .optional()
  .default(PAGINATION_DEFAULT_LIMIT);

export const productIdParamSchema = z
  .object({
    productId: z.string().uuid('Invalid productId UUID')
  })
  .strict();

export const listInventoryQuerySchema = z
  .object({
    page: pageQuerySchema,
    limit: limitQuerySchema,
    search: z.string().trim().max(PRODUCT_NAME_MAX_LENGTH).optional()
  })
  .strict();

export const paginationQuerySchema = z
  .object({
    page: pageQuerySchema,
    limit: limitQuerySchema
  })
  .strict();

export const updateReorderLevelSchema = z
  .object({
    reorder_level: z
      .number({ error: 'reorder_level must be an integer' })
      .int('reorder_level must be an integer')
      .min(0, 'reorder_level cannot be negative')
      .max(
        INVENTORY_REORDER_LEVEL_MAX,
        `reorder_level must be at most ${INVENTORY_REORDER_LEVEL_MAX}`
      )
  })
  .strict();

export const adjustStockSchema = z
  .object({
    change: z
      .number({ error: 'change must be an integer' })
      .int('change must be an integer')
      .min(-INVENTORY_CHANGE_MAX_ABS, `change must be at least -${INVENTORY_CHANGE_MAX_ABS}`)
      .max(INVENTORY_CHANGE_MAX_ABS, `change must be at most ${INVENTORY_CHANGE_MAX_ABS}`)
      .refine((value) => value !== 0, 'change cannot be zero'),
    reason: z.enum(ADMIN_ADJUSTMENT_REASONS),
    note: z
      .string()
      .trim()
      .max(
        INVENTORY_NOTE_MAX_LENGTH,
        `note must be at most ${INVENTORY_NOTE_MAX_LENGTH} characters`
      )
      .transform((value) => (value.length === 0 ? null : value))
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    request_id: z
      .string({ error: 'request_id is required' })
      .trim()
      .min(1, 'request_id cannot be blank')
      .max(
        INVENTORY_REQUEST_ID_MAX_LENGTH,
        `request_id must be at most ${INVENTORY_REQUEST_ID_MAX_LENGTH} characters`
      )
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.reason === 'restock' && data.change <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['change'],
        message: 'Restock adjustment change must be positive'
      });
    }

    if (data.reason === 'damage' && data.change >= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['change'],
        message: 'Damage adjustment change must be negative'
      });
    }
  });
