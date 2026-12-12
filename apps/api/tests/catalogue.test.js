import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Category } from '../src/modules/catalogue/category.model.js';
import { createCategory, escapeLikePattern } from '../src/modules/catalogue/catalogue.service.js';
import { createProductSchema } from '../src/modules/catalogue/catalogue.schemas.js';

describe('Catalogue schemas, helpers, and error mapping (unit)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('escapes PostgreSQL LIKE wildcards (%, _, backslash)', () => {
    expect(escapeLikePattern('100% pure_item\\test')).toBe('100\\% pure\\_item\\\\test');
  });

  it('enforces Zod maximum lengths and numeric upper bounds on products', () => {
    const validBase = {
      category_id: '11111111-1111-4111-8111-111111111111',
      sku: 'proto-001',
      name: 'Sample Item',
      description: 'Sample description',
      price_paisa: 1000,
      weight_grams: 250,
      codes: [{ code: '2001000000012', type: 'barcode' }]
    };

    expect(createProductSchema.safeParse(validBase).success).toBe(true);
    expect(createProductSchema.safeParse({ ...validBase, name: 'a'.repeat(161) }).success).toBe(
      false
    );
    expect(
      createProductSchema.safeParse({ ...validBase, description: 'a'.repeat(2001) }).success
    ).toBe(false);
    expect(createProductSchema.safeParse({ ...validBase, price_paisa: 100_000_001 }).success).toBe(
      false
    );
    expect(createProductSchema.safeParse({ ...validBase, weight_grams: 1_000_001 }).success).toBe(
      false
    );
  });

  it('keeps non-unique database errors as 500 instead of 409', async () => {
    vi.spyOn(Category, 'create').mockRejectedValueOnce(new Error('Unexpected DB failure'));

    await expect(createCategory({ name: 'Beverages' })).rejects.toThrow('Unexpected DB failure');
  });
});
