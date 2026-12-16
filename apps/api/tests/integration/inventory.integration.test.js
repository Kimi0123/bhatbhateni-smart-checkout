import { createRequire } from 'node:module';
import argon2 from 'argon2';
import { DatabaseError } from 'sequelize';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { sequelize } from '../../src/db/index.js';
import { ARGON2_OPTIONS } from '../../src/modules/auth/auth.service.js';
import { Category } from '../../src/modules/catalogue/category.model.js';
import { Product } from '../../src/modules/catalogue/product.model.js';
import { Inventory } from '../../src/modules/inventory/inventory.model.js';
import { PG_INT32_MAX } from '../../src/modules/inventory/inventory.service.js';
import { StockMovement } from '../../src/modules/inventory/stockMovement.model.js';
import { User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');
const inventoryMigration = require('../../src/db/migrations/20261213000001-create-inventory.cjs');
const stockMovementsMigration = require('../../src/db/migrations/20261213000002-create-stock-movements.cjs');
const devCatalogueSeeder = require('../../src/db/seeders/20261212000001-dev-catalogue.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

async function createUserAndToken(app, { name, email, password, role }) {
  const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);
  const user = await User.create({
    name,
    email,
    password_hash: passwordHash,
    role,
    is_active: true
  });

  const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
  expect(loginRes.status).toBe(200);
  return { user, token: loginRes.body.data.accessToken };
}

async function createProductViaApi(app, adminToken, overrides = {}) {
  const category =
    overrides.category || (await Category.create({ name: overrides.categoryName || 'Beverages' }));
  const res = await request(app)
    .post('/api/v1/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      category_id: category.id,
      sku: overrides.sku || 'INV-001',
      name: overrides.name || 'Inventory Sample',
      price_paisa: 5000,
      weight_grams: 250,
      codes: overrides.codes || [{ code: '2008000000011', type: 'barcode' }]
    });
  expect(res.status).toBe(201);
  return { category, product: res.body.data.product };
}

async function expectRejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject, but it resolved.');
}

describe('Inventory, stock movements, idempotency, and concurrency (integration)', () => {
  beforeAll(async () => {
    await sequelize.authenticate();
  });

  beforeEach(async () => {
    await sequelize.query(
      'TRUNCATE TABLE "stock_movements", "inventory", "product_codes", "products", "categories", "refresh_tokens", "users" RESTART IDENTITY;'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('backfills inventory rows (quantity 0) for products that already exist when inventory migration runs', async () => {
    const queryInterface = sequelize.getQueryInterface();
    const Sequelize = sequelize.constructor;

    await stockMovementsMigration.down(queryInterface);
    await inventoryMigration.down(queryInterface);

    try {
      const cat = await Category.create({ name: 'Pre-existing Cat' });
      const prod = await Product.create({
        category_id: cat.id,
        sku: 'PRE-001',
        name: 'Pre-existing Product',
        price_paisa: 1000,
        weight_grams: 100
      });

      await inventoryMigration.up(queryInterface, Sequelize);
      await stockMovementsMigration.up(queryInterface, Sequelize);

      const inv = await Inventory.findOne({ where: { product_id: prod.id } });
      expect(inv).not.toBeNull();
      expect(inv.quantity).toBe(0);
      expect(inv.reorder_level).toBe(0);
    } finally {
      const [tables] = await sequelize.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('inventory', 'stock_movements');`
      );
      const names = new Set(tables.map((t) => t.tablename));
      if (!names.has('inventory')) {
        await inventoryMigration.up(queryInterface, Sequelize);
      }
      if (!names.has('stock_movements')) {
        await stockMovementsMigration.up(queryInterface, Sequelize);
      }
    }
  });

  it('creates inventory (quantity 0) on product creation and leaves no inventory row if product creation fails', async () => {
    const app = createApp();
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'inv-create-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    const { category, product } = await createProductViaApi(app, adminToken, {
      sku: 'INV-CREATE-1',
      codes: [{ code: '2008000000011', type: 'barcode' }]
    });

    const inv = await Inventory.findOne({ where: { product_id: product.id } });
    expect(inv).not.toBeNull();
    expect(inv.quantity).toBe(0);
    expect(inv.reorder_level).toBe(0);

    // Failed product creation (duplicate barcode) leaves no new inventory row.
    const countBefore = await Inventory.count();
    const failedRes = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category_id: category.id,
        sku: 'INV-CREATE-FAIL',
        name: 'Should Rollback',
        price_paisa: 5000,
        weight_grams: 200,
        codes: [{ code: '2008000000011', type: 'barcode' }]
      });
    expect(failedRes.status).toBe(409);
    expect(await Inventory.count()).toBe(countBefore);
  });

  it('enforces role access (no customer/anon access, staff read-only, admin adjusts)', async () => {
    const app = createApp();
    const { token: customerToken } = await createUserAndToken(app, {
      name: 'Customer',
      email: 'inv-cust@example.com',
      password: 'Password123!',
      role: 'customer'
    });
    const { token: staffToken } = await createUserAndToken(app, {
      name: 'Staff',
      email: 'inv-staff@example.com',
      password: 'Password123!',
      role: 'staff'
    });
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'inv-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    const { product } = await createProductViaApi(app, adminToken);

    const readRoutes = [
      '/api/v1/inventory',
      '/api/v1/inventory/low-stock',
      `/api/v1/inventory/${product.id}`,
      `/api/v1/inventory/${product.id}/movements`
    ];

    for (const route of readRoutes) {
      expect((await request(app).get(route)).status).toBe(401);
      const custRes = await request(app).get(route).set('Authorization', `Bearer ${customerToken}`);
      expect(custRes.status).toBe(403);
      expect(custRes.body.error.code).toBe('FORBIDDEN');

      const staffRes = await request(app).get(route).set('Authorization', `Bearer ${staffToken}`);
      expect(staffRes.status).toBe(200);
    }

    // Customer and staff cannot adjust or update reorder_level.
    for (const token of [customerToken, staffToken]) {
      const adjRes = await request(app)
        .post(`/api/v1/inventory/${product.id}/adjust`)
        .set('Authorization', `Bearer ${token}`)
        .send({ change: 5, reason: 'restock', request_id: 'denied-adj' });
      expect(adjRes.status).toBe(403);
      expect(adjRes.body.error.code).toBe('FORBIDDEN');

      const reorderRes = await request(app)
        .patch(`/api/v1/inventory/${product.id}/reorder-level`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reorder_level: 10 });
      expect(reorderRes.status).toBe(403);
      expect(reorderRes.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('handles restock, damage, correction, rejects sale/below-zero/overflow, while DB permits negative sale', async () => {
    const app = createApp();
    const { user: adminUser, token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'adj-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const { product } = await createProductViaApi(app, adminToken);

    const restockRes = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 15, reason: 'restock', note: '  Delivery 1  ', request_id: 'adj-1' });
    expect(restockRes.status).toBe(200);
    expect(restockRes.body.data.quantity_after).toBe(15);
    expect(restockRes.body.data.movement).toMatchObject({
      product_id: product.id,
      change: 15,
      quantity_after: 15,
      reason: 'restock',
      note: 'Delivery 1',
      actor_id: adminUser.id,
      request_id: 'adj-1'
    });

    const damageRes = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -3, reason: 'damage', request_id: 'adj-2' });
    expect(damageRes.status).toBe(200);
    expect(damageRes.body.data.quantity_after).toBe(12);

    const corrNeg = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -2, reason: 'correction', request_id: 'adj-3' });
    expect(corrNeg.status).toBe(200);
    expect(corrNeg.body.data.quantity_after).toBe(10);

    const corrPos = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 5, reason: 'correction', request_id: 'adj-4' });
    expect(corrPos.status).toBe(200);
    expect(corrPos.body.data.quantity_after).toBe(15);

    // Invalid reason ('sale'), sign errors, and zero change -> 400 VALIDATION_ERROR.
    for (const badBody of [
      { change: -1, reason: 'sale', request_id: 'bad-sale' },
      { change: -1, reason: 'restock', request_id: 'bad-restock' },
      { change: 1, reason: 'damage', request_id: 'bad-damage' },
      { change: 0, reason: 'correction', request_id: 'bad-zero' }
    ]) {
      const badRes = await request(app)
        .post(`/api/v1/inventory/${product.id}/adjust`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(badBody);
      expect(badRes.status).toBe(400);
      expect(badRes.body.error.code).toBe('VALIDATION_ERROR');
    }

    // Cannot reduce stock below zero manually.
    const belowZero = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -16, reason: 'correction', request_id: 'below-zero' });
    expect(belowZero.status).toBe(400);
    expect(belowZero.body.error.code).toBe('INSUFFICIENT_STOCK');

    // Resulting quantity outside signed 32-bit integer range returns 400, never 500.
    await Inventory.update({ quantity: PG_INT32_MAX }, { where: { product_id: product.id } });
    const overflowRes = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 1, reason: 'restock', request_id: 'overflow-1' });
    expect(overflowRes.status).toBe(400);
    expect(overflowRes.body.error.code).toBe('QUANTITY_OUT_OF_RANGE');

    // Database itself allows negative stock and 'sale' movement for future paid sales.
    await Inventory.update({ quantity: -2 }, { where: { product_id: product.id } });
    await StockMovement.create({
      product_id: product.id,
      change: -2,
      quantity_after: -2,
      reason: 'sale',
      note: null,
      actor_id: adminUser.id,
      request_id: 'future-paid-sale-1'
    });
    const invRow = await Inventory.findOne({ where: { product_id: product.id } });
    expect(invRow.quantity).toBe(-2);
  });

  it('allows positive restock/correction when stock is already negative while rejecting negative adjustments', async () => {
    const app = createApp();
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'neg-recover-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const { product } = await createProductViaApi(app, adminToken, {
      sku: 'NEG-REC-1',
      codes: [{ code: '2008000000097', type: 'barcode' }]
    });

    await Inventory.update({ quantity: -3 }, { where: { product_id: product.id } });

    const damageFromNeg = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -1, reason: 'damage', request_id: 'neg-rec-dmg-1' });
    expect(damageFromNeg.status).toBe(400);
    expect(damageFromNeg.body.error.code).toBe('INSUFFICIENT_STOCK');

    const restockPartial = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 2, reason: 'restock', request_id: 'neg-rec-restock-1' });
    expect(restockPartial.status).toBe(200);
    expect(restockPartial.body.data.quantity_after).toBe(-1);

    const corrPositive = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 5, reason: 'correction', request_id: 'neg-rec-corr-1' });
    expect(corrPositive.status).toBe(200);
    expect(corrPositive.body.data.quantity_after).toBe(4);

    const inv = await Inventory.findOne({ where: { product_id: product.id } });
    expect(inv.quantity).toBe(4);
  });

  it('handles request_id idempotency with trimmed/empty note normalization and 409 conflicts', async () => {
    const app = createApp();
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'idem-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const { product } = await createProductViaApi(app, adminToken);

    // First request with whitespace-only note -> normalized to null, quantity_after = 10.
    const first = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 10, reason: 'restock', note: '  \t  ', request_id: 'idem-req-1' });
    expect(first.status).toBe(200);
    expect(first.body.data.replayed).toBe(false);
    expect(first.body.data.quantity_after).toBe(10);
    expect(first.body.data.movement.note).toBeNull();

    // Change stock afterward to 15.
    const secondAdj = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 5, reason: 'restock', note: '  Extra box ', request_id: 'idem-req-2' });
    expect(secondAdj.status).toBe(200);
    expect(secondAdj.body.data.quantity_after).toBe(15);

    // Repeat first request with omitted note, empty string, and null -> returns ORIGINAL movement (quantity_after: 10).
    for (const noteVariant of [undefined, null, '', '   ']) {
      const payload = { change: 10, reason: 'restock', request_id: 'idem-req-1' };
      if (noteVariant !== undefined) payload.note = noteVariant;

      const replay = await request(app)
        .post(`/api/v1/inventory/${product.id}/adjust`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload);

      expect(replay.status).toBe(200);
      expect(replay.body.data.replayed).toBe(true);
      expect(replay.body.data.quantity_after).toBe(10);
      expect(replay.body.data.movement.id).toBe(first.body.data.movement.id);
    }

    // Repeat second request with trimmed-equivalent note -> returns original movement.
    const replaySecond = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 5, reason: 'restock', note: 'Extra box', request_id: 'idem-req-2' });
    expect(replaySecond.status).toBe(200);
    expect(replaySecond.body.data.replayed).toBe(true);
    expect(replaySecond.body.data.movement.id).toBe(secondAdj.body.data.movement.id);

    // Different details with existing request_id -> 409 IDEMPOTENCY_CONFLICT.
    const conflictDiffChange = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 9, reason: 'restock', request_id: 'idem-req-1' });
    expect(conflictDiffChange.status).toBe(409);
    expect(conflictDiffChange.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    const conflictDiffNote = await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 10, reason: 'restock', note: 'Different note', request_id: 'idem-req-1' });
    expect(conflictDiffNote.status).toBe(409);
    expect(conflictDiffNote.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Stock remained 15 and only 2 movements exist.
    const inv = await Inventory.findOne({ where: { product_id: product.id } });
    expect(inv.quantity).toBe(15);
    expect(await StockMovement.count({ where: { product_id: product.id } })).toBe(2);
  });

  it('lists low stock only for active products in active categories and paginates movement history', async () => {
    const app = createApp();
    const { token: staffToken } = await createUserAndToken(app, {
      name: 'Staff',
      email: 'low-staff@example.com',
      password: 'Password123!',
      role: 'staff'
    });
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'low-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    const activeCat = await Category.create({ name: 'Active Stock Cat', is_active: true });
    const inactiveCat = await Category.create({ name: 'Inactive Stock Cat', is_active: false });

    const { product: lowActive } = await createProductViaApi(app, adminToken, {
      category: activeCat,
      sku: 'LOW-1',
      name: 'Active Low Item',
      codes: [{ code: '2008000000011', type: 'barcode' }]
    });
    const { product: healthyActive } = await createProductViaApi(app, adminToken, {
      category: activeCat,
      sku: 'LOW-2',
      name: 'Active Healthy Item',
      codes: [{ code: '2008000000028', type: 'barcode' }]
    });
    const { product: lowInactiveProd } = await createProductViaApi(app, adminToken, {
      category: activeCat,
      sku: 'LOW-3',
      name: 'Inactive Low Item',
      codes: [{ code: '2008000000035', type: 'barcode' }]
    });
    const { product: lowInactiveCatProd } = await createProductViaApi(app, adminToken, {
      category: inactiveCat,
      sku: 'LOW-4',
      name: 'Inactive Category Low Item',
      codes: [{ code: '2008000000042', type: 'barcode' }]
    });

    await Product.update({ is_active: false }, { where: { id: lowInactiveProd.id } });

    // Set reorder_level = 5 on lowActive (quantity 0 <= 5 -> low stock) and healthyActive (adjust to 10 > 5).
    await request(app)
      .patch(`/api/v1/inventory/${lowActive.id}/reorder-level`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reorder_level: 5 });
    await request(app)
      .patch(`/api/v1/inventory/${healthyActive.id}/reorder-level`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reorder_level: 5 });
    await request(app)
      .post(`/api/v1/inventory/${healthyActive.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 10, reason: 'restock', request_id: 'healthy-restock' });

    // lowInactiveProd and lowInactiveCatProd both have quantity 0 <= reorder_level 0, but must be excluded.
    expect(lowInactiveCatProd.id).toBeDefined();

    const lowStockRes = await request(app)
      .get('/api/v1/inventory/low-stock')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(lowStockRes.status).toBe(200);
    expect(lowStockRes.body.data.items.map((row) => row.product_id)).toEqual([lowActive.id]);

    // Movement history pagination.
    for (let i = 1; i <= 3; i += 1) {
      await request(app)
        .post(`/api/v1/inventory/${lowActive.id}/adjust`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ change: 1, reason: 'restock', request_id: `hist-${i}` });
    }
    const page1 = await request(app)
      .get(`/api/v1/inventory/${lowActive.id}/movements?page=1&limit=2`)
      .set('Authorization', `Bearer ${staffToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.items).toHaveLength(2);
    expect(page1.body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      total_pages: 2
    });
  });

  it('enforces append-only stock_movements and database CHECK constraints', async () => {
    const app = createApp();
    const { user: adminUser, token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'trigger-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const { product } = await createProductViaApi(app, adminToken);

    await request(app)
      .post(`/api/v1/inventory/${product.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 5, reason: 'restock', request_id: 'append-only-1' });

    const updateErr = await expectRejection(
      sequelize.query(`UPDATE "stock_movements" SET "change" = 99;`)
    );
    expect(updateErr).toBeInstanceOf(DatabaseError);
    expect(updateErr.original?.message).toContain('append-only');

    const deleteErr = await expectRejection(sequelize.query(`DELETE FROM "stock_movements";`));
    expect(deleteErr).toBeInstanceOf(DatabaseError);
    expect(deleteErr.original?.message).toContain('append-only');

    const zeroErr = await expectRejection(
      sequelize.query(
        `INSERT INTO "stock_movements" ("product_id", "change", "quantity_after", "reason", "actor_id", "request_id")
         VALUES ($1, 0, 5, 'correction', $2, 'zero-sql');`,
        { bind: [product.id, adminUser.id] }
      )
    );
    expect(zeroErr).toBeInstanceOf(DatabaseError);
    expect(zeroErr.original?.constraint).toBe('stock_movements_change_non_zero');

    const reorderErr = await expectRejection(
      sequelize.query(`UPDATE "inventory" SET "reorder_level" = -1 WHERE "product_id" = $1;`, {
        bind: [product.id]
      })
    );
    expect(reorderErr).toBeInstanceOf(DatabaseError);
    expect(reorderErr.original?.constraint).toBe('inventory_reorder_level_non_negative');
  });

  it('serializes concurrent adjustments and concurrent repeats of the same request_id', async () => {
    const app = createApp();
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'conc-inv-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const { product } = await createProductViaApi(app, adminToken);

    // 10 concurrent distinct adjustments (+5 each = +50).
    const distinctCalls = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .post(`/api/v1/inventory/${product.id}/adjust`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ change: 5, reason: 'restock', request_id: `conc-distinct-${idx}` })
    );
    const distinctResults = await Promise.all(distinctCalls);
    for (const res of distinctResults) {
      expect(res.status).toBe(200);
    }

    const invAfterDistinct = await Inventory.findOne({ where: { product_id: product.id } });
    const [sumRows] = await sequelize.query(
      `SELECT COALESCE(SUM("change"), 0)::int AS total_change FROM "stock_movements" WHERE "product_id" = $1;`,
      { bind: [product.id] }
    );
    expect(invAfterDistinct.quantity).toBe(50);
    expect(invAfterDistinct.quantity).toBe(sumRows[0].total_change);

    // 10 concurrent repeats of the SAME request_id (+7 once -> 57).
    const repeatCalls = Array.from({ length: 10 }, () =>
      request(app)
        .post(`/api/v1/inventory/${product.id}/adjust`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ change: 7, reason: 'restock', note: 'Batch', request_id: 'conc-same-req' })
    );
    const repeatResults = await Promise.all(repeatCalls);
    const movementIds = new Set(repeatResults.map((res) => res.body.data.movement.id));
    const quantitiesAfter = new Set(repeatResults.map((res) => res.body.data.quantity_after));

    for (const res of repeatResults) {
      expect(res.status).toBe(200);
    }
    expect(repeatResults.filter((res) => res.body.data.replayed === false)).toHaveLength(1);
    expect(repeatResults.filter((res) => res.body.data.replayed === true)).toHaveLength(9);
    expect(movementIds.size).toBe(1);
    expect([...quantitiesAfter]).toEqual([57]);

    const invAfterRepeat = await Inventory.findOne({ where: { product_id: product.id } });
    expect(invAfterRepeat.quantity).toBe(57);
    expect(await StockMovement.count({ where: { request_id: 'conc-same-req' } })).toBe(1);
  }, 15_000);

  it('seeder undo keeps seeded products that have stock history, reports them, and does not fail halfway', async () => {
    const app = createApp();
    const { token: adminToken } = await createUserAndToken(app, {
      name: 'Admin',
      email: 'seed-undo-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const queryInterface = sequelize.getQueryInterface();

    await devCatalogueSeeder.up(queryInterface);
    expect(await Product.count()).toBe(20);
    expect(await Inventory.count()).toBe(20);

    const seededWithHistory = await Product.findOne({ where: { sku: 'PROTO-BEV-001' } });
    const adjRes = await request(app)
      .post(`/api/v1/inventory/${seededWithHistory.id}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: 12, reason: 'restock', request_id: 'seed-history-1' });
    expect(adjRes.status).toBe(200);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await devCatalogueSeeder.down(queryInterface);

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('PROTO-BEV-001'));
    expect(await Product.findAll()).toHaveLength(1);
    expect((await Product.findOne()).sku).toBe('PROTO-BEV-001');
    expect(
      (await Inventory.findOne({ where: { product_id: seededWithHistory.id } })).quantity
    ).toBe(12);
    expect(await StockMovement.count({ where: { product_id: seededWithHistory.id } })).toBe(1);
    expect((await Category.findAll()).map((c) => c.name)).toEqual(['Prototype Beverages']);
  });
});
