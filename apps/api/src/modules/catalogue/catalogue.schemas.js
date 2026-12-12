import { z } from 'zod';
import { CATEGORY_NAME_MAX_LENGTH } from './category.model.js';
import {
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_NAME_MAX_LENGTH,
  PRODUCT_PRICE_MAX_PAISA,
  PRODUCT_SKU_MAX_LENGTH,
  PRODUCT_WEIGHT_MAX_GRAMS
} from './product.model.js';
import {
  BARCODE_REGEX,
  PRODUCT_CODE_MAX_COUNT,
  PRODUCT_CODE_MAX_LENGTH,
  PRODUCT_CODE_MIN_COUNT,
  PRODUCT_CODE_TYPES,
  QR_CODE_REGEX
} from './productCode.model.js';

export const PAGINATION_DEFAULT_LIMIT = 20;
export const PAGINATION_MAX_LIMIT = 100;

const booleanQuerySchema = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional()
  .default(false);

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

export const idParamSchema = z
  .object({
    id: z.string().uuid('Invalid UUID identifier')
  })
  .strict();

export const codeParamSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, 'Code is required')
      .max(PRODUCT_CODE_MAX_LENGTH, `Code must be at most ${PRODUCT_CODE_MAX_LENGTH} characters`)
  })
  .strict();

export const listCategoriesQuerySchema = z
  .object({
    page: pageQuerySchema,
    limit: limitQuerySchema,
    search: z.string().trim().max(CATEGORY_NAME_MAX_LENGTH).optional(),
    include_inactive: booleanQuerySchema
  })
  .strict();

export const createCategorySchema = z
  .object({
    name: z
      .string({ error: 'Category name is required' })
      .trim()
      .min(1, 'Category name cannot be blank')
      .max(
        CATEGORY_NAME_MAX_LENGTH,
        `Category name must be at most ${CATEGORY_NAME_MAX_LENGTH} characters`
      ),
    is_active: z.boolean().optional()
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Category name cannot be blank')
      .max(
        CATEGORY_NAME_MAX_LENGTH,
        `Category name must be at most ${CATEGORY_NAME_MAX_LENGTH} characters`
      )
      .optional(),
    is_active: z.boolean().optional()
  })
  .strict()
  .refine((data) => data.name !== undefined || data.is_active !== undefined, {
    message: 'At least one field must be provided'
  });

const productCodeItemSchema = z
  .object({
    code: z
      .string({ error: 'Code value is required' })
      .trim()
      .min(1, 'Code cannot be blank')
      .max(PRODUCT_CODE_MAX_LENGTH, `Code must be at most ${PRODUCT_CODE_MAX_LENGTH} characters`),
    type: z.enum(PRODUCT_CODE_TYPES)
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.type === 'barcode' && !BARCODE_REGEX.test(data.code)) {
      ctx.addIssue({
        code: 'custom',
        path: ['code'],
        message: 'Barcode must be 8 to 14 digits'
      });
    }

    if (data.type === 'qr' && !QR_CODE_REGEX.test(data.code)) {
      ctx.addIssue({
        code: 'custom',
        path: ['code'],
        message: 'QR code may only contain URL-safe characters (A-Z, a-z, 0-9, ., _, ~, -)'
      });
    }
  });

const productCodesArraySchema = z
  .array(productCodeItemSchema)
  .min(PRODUCT_CODE_MIN_COUNT, `At least ${PRODUCT_CODE_MIN_COUNT} product code is required`)
  .max(PRODUCT_CODE_MAX_COUNT, `At most ${PRODUCT_CODE_MAX_COUNT} product codes are allowed`)
  .superRefine((codes, ctx) => {
    const seen = new Set();
    codes.forEach((item, index) => {
      if (seen.has(item.code)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'code'],
          message: 'Duplicate code within the same product request'
        });
      }
      seen.add(item.code);
    });
  });

export const listProductsQuerySchema = z
  .object({
    page: pageQuerySchema,
    limit: limitQuerySchema,
    search: z.string().trim().max(PRODUCT_NAME_MAX_LENGTH).optional(),
    category_id: z.string().uuid('category_id must be a valid UUID').optional(),
    include_inactive: booleanQuerySchema
  })
  .strict();

export const createProductSchema = z
  .object({
    category_id: z.string({ error: 'category_id is required' }).uuid('Invalid category_id UUID'),
    sku: z
      .string({ error: 'SKU is required' })
      .trim()
      .min(1, 'SKU cannot be blank')
      .max(PRODUCT_SKU_MAX_LENGTH, `SKU must be at most ${PRODUCT_SKU_MAX_LENGTH} characters`)
      .transform((value) => value.toUpperCase()),
    name: z
      .string({ error: 'Product name is required' })
      .trim()
      .min(1, 'Product name cannot be blank')
      .max(
        PRODUCT_NAME_MAX_LENGTH,
        `Product name must be at most ${PRODUCT_NAME_MAX_LENGTH} characters`
      ),
    description: z
      .string()
      .trim()
      .max(
        PRODUCT_DESCRIPTION_MAX_LENGTH,
        `Description must be at most ${PRODUCT_DESCRIPTION_MAX_LENGTH} characters`
      )
      .nullable()
      .optional(),
    price_paisa: z
      .number({ error: 'price_paisa must be an integer' })
      .int('price_paisa must be an integer')
      .min(1, 'price_paisa must be greater than 0')
      .max(PRODUCT_PRICE_MAX_PAISA, `price_paisa must be at most ${PRODUCT_PRICE_MAX_PAISA}`),
    weight_grams: z
      .number({ error: 'weight_grams must be an integer' })
      .int('weight_grams must be an integer')
      .min(1, 'weight_grams must be greater than 0')
      .max(PRODUCT_WEIGHT_MAX_GRAMS, `weight_grams must be at most ${PRODUCT_WEIGHT_MAX_GRAMS}`),
    is_active: z.boolean().optional(),
    codes: productCodesArraySchema
  })
  .strict();

export const updateProductSchema = z
  .object({
    category_id: z.string().uuid('Invalid category_id UUID').optional(),
    sku: z
      .string()
      .trim()
      .min(1, 'SKU cannot be blank')
      .max(PRODUCT_SKU_MAX_LENGTH, `SKU must be at most ${PRODUCT_SKU_MAX_LENGTH} characters`)
      .transform((value) => value.toUpperCase())
      .optional(),
    name: z
      .string()
      .trim()
      .min(1, 'Product name cannot be blank')
      .max(
        PRODUCT_NAME_MAX_LENGTH,
        `Product name must be at most ${PRODUCT_NAME_MAX_LENGTH} characters`
      )
      .optional(),
    description: z
      .string()
      .trim()
      .max(
        PRODUCT_DESCRIPTION_MAX_LENGTH,
        `Description must be at most ${PRODUCT_DESCRIPTION_MAX_LENGTH} characters`
      )
      .nullable()
      .optional(),
    price_paisa: z
      .number()
      .int('price_paisa must be an integer')
      .min(1, 'price_paisa must be greater than 0')
      .max(PRODUCT_PRICE_MAX_PAISA, `price_paisa must be at most ${PRODUCT_PRICE_MAX_PAISA}`)
      .optional(),
    weight_grams: z
      .number()
      .int('weight_grams must be an integer')
      .min(1, 'weight_grams must be greater than 0')
      .max(PRODUCT_WEIGHT_MAX_GRAMS, `weight_grams must be at most ${PRODUCT_WEIGHT_MAX_GRAMS}`)
      .optional(),
    is_active: z.boolean().optional(),
    codes: productCodesArraySchema.optional()
  })
  .strict()
  .refine(
    (data) =>
      data.category_id !== undefined ||
      data.sku !== undefined ||
      data.name !== undefined ||
      data.description !== undefined ||
      data.price_paisa !== undefined ||
      data.weight_grams !== undefined ||
      data.is_active !== undefined ||
      data.codes !== undefined,
    { message: 'At least one field must be provided' }
  );
