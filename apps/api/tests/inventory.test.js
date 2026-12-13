import { describe, expect, it } from 'vitest';
import {
  adjustStockSchema,
  INVENTORY_CHANGE_MAX_ABS,
  updateReorderLevelSchema
} from '../src/modules/inventory/inventory.schemas.js';
import { INVENTORY_REORDER_LEVEL_MAX } from '../src/modules/inventory/inventory.model.js';

describe('Inventory Zod schemas (unit)', () => {
  it('enforces reason sign rules, bounds, and note normalization on adjustStockSchema', () => {
    expect(
      adjustStockSchema.parse({
        change: 10,
        reason: 'restock',
        note: '   ',
        request_id: '  req-1  '
      })
    ).toEqual({
      change: 10,
      reason: 'restock',
      note: null,
      request_id: 'req-1'
    });

    expect(
      adjustStockSchema.parse({
        change: -5,
        reason: 'damage',
        note: '  crushed box  ',
        request_id: 'req-2'
      })
    ).toEqual({
      change: -5,
      reason: 'damage',
      note: 'crushed box',
      request_id: 'req-2'
    });

    expect(
      adjustStockSchema.safeParse({ change: 4, reason: 'correction', request_id: 'req-3' }).success
    ).toBe(true);
    expect(
      adjustStockSchema.safeParse({ change: -4, reason: 'correction', request_id: 'req-4' }).success
    ).toBe(true);

    // Sign/reason mismatches, zero, reserved 'sale', and bounds.
    expect(
      adjustStockSchema.safeParse({ change: -1, reason: 'restock', request_id: 'r1' }).success
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({ change: 1, reason: 'damage', request_id: 'r2' }).success
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({ change: 0, reason: 'correction', request_id: 'r3' }).success
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({ change: -1, reason: 'sale', request_id: 'r4' }).success
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({
        change: INVENTORY_CHANGE_MAX_ABS + 1,
        reason: 'restock',
        request_id: 'r5'
      }).success
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({
        change: -(INVENTORY_CHANGE_MAX_ABS + 1),
        reason: 'damage',
        request_id: 'r6'
      }).success
    ).toBe(false);
  });

  it('enforces reorder_level bounds on updateReorderLevelSchema', () => {
    expect(updateReorderLevelSchema.safeParse({ reorder_level: 0 }).success).toBe(true);
    expect(
      updateReorderLevelSchema.safeParse({ reorder_level: INVENTORY_REORDER_LEVEL_MAX }).success
    ).toBe(true);
    expect(updateReorderLevelSchema.safeParse({ reorder_level: -1 }).success).toBe(false);
    expect(
      updateReorderLevelSchema.safeParse({ reorder_level: INVENTORY_REORDER_LEVEL_MAX + 1 }).success
    ).toBe(false);
  });
});
