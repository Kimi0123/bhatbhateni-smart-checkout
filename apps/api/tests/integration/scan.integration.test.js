import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { sequelize } from '../../src/db/index.js';
import { Category } from '../../src/modules/catalogue/category.model.js';
import { Product } from '../../src/modules/catalogue/product.model.js';
import { ProductCode } from '../../src/modules/catalogue/productCode.model.js';
import { CART_ITEM_MAX_QUANTITY, CartItem } from '../../src/modules/sessions/cartItem.model.js';
import { SESSION_SCAN_MAX_EVENTS, ScanEvent } from '../../src/modules/sessions/scanEvent.model.js';
import { ShoppingSession } from '../../src/modules/sessions/shoppingSession.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { truncateAllTables } from './helpers/truncateAll.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');
const cartItemsMigration = require('../../src/db/migrations/20270102000001-create-cart-items.cjs');
const scanEventsMigration = require('../../src/db/migrations/20270102000002-create-scan-events.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

async function createAndLoginUser(
  app,
  { name, email, role = 'customer', password = 'StrongUserPass123!' }
) {
  const regRes = await request(app).post('/api/v1/auth/register').send({
    name,
    email,
    password
  });
  expect(regRes.status).toBe(201);

  if (role !== 'customer') {
    await User.update({ role }, { where: { id: regRes.body.data.user.id } });
  }

  const loginRes = await request(app).post('/api/v1/auth/login').send({
    email,
    password
  });
  expect(loginRes.status).toBe(200);

  return {
    user: { ...regRes.body.data.user, role },
    token: loginRes.body.data.accessToken
  };
}

async function seedCatalogueProduct({
  sku = 'TEST-SKU-001',
  name = 'Demo Biscuit Pack',
  price_paisa = 12500,
  weight_grams = 250,
  is_active = true,
  categoryActive = true,
  categoryName = 'Snacks',
  codes = [{ code: '0012345678905', type: 'barcode' }]
} = {}) {
  const category = await Category.create({
    name: `${categoryName}-${crypto.randomUUID().slice(0, 6)}`,
    is_active: categoryActive
  });

  const product = await Product.create({
    category_id: category.id,
    sku,
    name,
    description: 'Academic test item',
    price_paisa,
    weight_grams,
    is_active
  });

  for (const item of codes) {
    await ProductCode.create({
      product_id: product.id,
      code: item.code,
      type: item.type
    });
  }

  return { category, product };
}

async function expectConstraintRejection(promise, constraintName) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }

  expect(caught).not.toBeNull();
  expect(caught.original?.constraint ?? caught.parent?.constraint).toBe(constraintName);
}

describe('Scanning and cart lines API & schema integration', () => {
  let app;

  beforeAll(async () => {
    await sequelize.authenticate();
    app = createApp();
  });

  beforeEach(async () => {
    app = createApp();
    await truncateAllTables(sequelize);
  });

  afterAll(async () => {
    await truncateAllTables(sequelize);
    await sequelize.close();
  });

  it('allows customer on own session, rejects unauthenticated, staff, admin, deactivated customer, and foreign or unknown sessions', async () => {
    const customerA = await createAndLoginUser(app, {
      name: 'Customer A',
      email: 'scan-a@example.com'
    });
    const customerB = await createAndLoginUser(app, {
      name: 'Customer B',
      email: 'scan-b@example.com'
    });
    const staff = await createAndLoginUser(app, {
      name: 'Staff User',
      email: 'scan-staff@example.com',
      role: 'staff'
    });
    const admin = await createAndLoginUser(app, {
      name: 'Admin User',
      email: 'scan-admin@example.com',
      role: 'admin'
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(startRes.status).toBe(201);
    const sessionId = startRes.body.data.session.id;

    const noAuth = await request(app).post(`/api/v1/sessions/${sessionId}/scan`).send({
      code: '2000000000015',
      source: 'camera',
      client_event_id: 'evt-noauth'
    });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('UNAUTHORIZED');

    for (const actor of [staff, admin]) {
      const forbidden = await request(app)
        .post(`/api/v1/sessions/${sessionId}/scan`)
        .set('Authorization', `Bearer ${actor.token}`)
        .send({
          code: '2000000000015',
          source: 'camera',
          client_event_id: `evt-${actor.user.role}`
        });
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.error.code).toBe('FORBIDDEN');
    }

    const otherCustomerRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({
        code: '2000000000015',
        source: 'manual',
        client_event_id: 'evt-other'
      });
    expect(otherCustomerRes.status).toBe(404);
    expect(otherCustomerRes.body.error.code).toBe('NOT_FOUND');

    const unknownSessionRes = await request(app)
      .post(`/api/v1/sessions/${crypto.randomUUID()}/scan`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        code: '2000000000015',
        source: 'camera',
        client_event_id: 'evt-unknown-sess'
      });
    expect(unknownSessionRes.status).toBe(404);
    expect(unknownSessionRes.body.error.code).toBe('NOT_FOUND');

    await User.update({ is_active: false }, { where: { id: customerA.user.id } });
    const deactivatedRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        code: '2000000000015',
        source: 'camera',
        client_event_id: 'evt-deactivated'
      });
    expect(deactivatedRes.status).toBe(401);
    expect(deactivatedRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects control characters, invalid params, unknown fields, and trims code while preserving leading zeros', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Validation Customer',
      email: 'scan-val@example.com'
    });
    const { product } = await seedCatalogueProduct({
      sku: 'ZERO-BAR-01',
      name: 'Leading Zero Noodles',
      price_paisa: 4500,
      codes: [{ code: '0012345678905', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    const sessionId = startRes.body.data.session.id;

    const badParam = await request(app)
      .post('/api/v1/sessions/not-a-uuid/scan')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '0012345678905', source: 'camera', client_event_id: 'evt-1' });
    expect(badParam.status).toBe(400);
    expect(badParam.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        code: '0012345678905',
        source: 'camera',
        client_event_id: 'evt-2',
        user_id: customer.user.id
      });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    for (const badCode of ['0012345\u00008905', '0012345\n678905', '0012345\t678905']) {
      const ctrlRes = await request(app)
        .post(`/api/v1/sessions/${sessionId}/scan`)
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          code: badCode,
          source: 'manual',
          client_event_id: `evt-ctrl-${Math.random().toString(36).slice(2, 8)}`
        });
      expect(ctrlRes.status).toBe(400);
      expect(ctrlRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(ctrlRes.body)).not.toContain('0012345');
    }

    const paddedScan = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        code: '   0012345678905   ',
        source: 'manual',
        client_event_id: 'evt-leading-zeros'
      });

    expect(paddedScan.status).toBe(200);
    expect(paddedScan.body.data).toMatchObject({
      outcome: 'added',
      replayed: false,
      product: {
        id: product.id,
        name: 'Leading Zero Noodles',
        sku: 'ZERO-BAR-01',
        unit_price_paisa: 4500
      },
      cart_item: {
        product_id: product.id,
        quantity: 1,
        line_total_paisa: 4500
      }
    });

    const recorded = await ScanEvent.findOne({
      where: { session_id: sessionId, client_event_id: 'evt-leading-zeros' }
    });
    expect(recorded.code).toBe('0012345678905');
  });

  it('handles all five outcomes, cross-code 3s duplicate rule, SQL-aged window, unavailable hiding, live price, and activity extension', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Outcome Customer',
      email: 'scan-outcomes@example.com'
    });

    const { product: activeProduct } = await seedCatalogueProduct({
      sku: 'OUT-ACTIVE-01',
      name: 'Fresh Milk 1L',
      price_paisa: 11000,
      codes: [
        { code: '2000000000107', type: 'barcode' },
        { code: 'QR_MILK_1L', type: 'qr' }
      ]
    });

    const { product: inactiveProduct } = await seedCatalogueProduct({
      sku: 'OUT-INACT-PROD',
      name: 'Retired Tea',
      price_paisa: 8000,
      is_active: false,
      categoryActive: true,
      codes: [{ code: '2000000000206', type: 'barcode' }]
    });

    const { product: inactiveCategoryProduct } = await seedCatalogueProduct({
      sku: 'OUT-INACT-CAT',
      name: 'Hidden Category Juice',
      price_paisa: 9500,
      is_active: true,
      categoryActive: false,
      codes: [{ code: '2000000000305', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    const session = startRes.body.data.session;
    const sessionId = session.id;

    // 1. Unknown code repeated twice must NEVER trigger confirm_duplicate.
    const unknown1 = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '9999999999999', source: 'camera', client_event_id: 'evt-unk-1' });
    expect(unknown1.status).toBe(200);
    expect(unknown1.body.data.outcome).toBe('unknown_code');
    expect(unknown1.body.data.replayed).toBe(false);
    expect(unknown1.body.data.product).toBeUndefined();
    expect(unknown1.body.data.cart_item).toBeUndefined();
    expect(new Date(unknown1.body.data.session.last_activity_at).getTime()).toBeGreaterThanOrEqual(
      new Date(session.last_activity_at).getTime()
    );

    const unknown2 = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '9999999999999', source: 'camera', client_event_id: 'evt-unk-2' });
    expect(unknown2.status).toBe(200);
    expect(unknown2.body.data.outcome).toBe('unknown_code');

    // 2. Inactive product and inactive category return product_unavailable without product details in body,
    // while storing product_id internally on scan_events for analytics.
    const inactProdRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000206', source: 'manual', client_event_id: 'evt-inact-prod' });
    expect(inactProdRes.status).toBe(200);
    expect(inactProdRes.body.data.outcome).toBe('product_unavailable');
    expect(inactProdRes.body.data.product).toBeUndefined();
    expect(inactProdRes.body.data.cart_item).toBeUndefined();

    const inactCatRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000305', source: 'camera', client_event_id: 'evt-inact-cat' });
    expect(inactCatRes.status).toBe(200);
    expect(inactCatRes.body.data.outcome).toBe('product_unavailable');
    expect(inactCatRes.body.data.product).toBeUndefined();
    expect(inactCatRes.body.data.cart_item).toBeUndefined();

    const storedInactProd = await ScanEvent.findOne({
      where: { session_id: sessionId, client_event_id: 'evt-inact-prod' }
    });
    const storedInactCat = await ScanEvent.findOne({
      where: { session_id: sessionId, client_event_id: 'evt-inact-cat' }
    });
    expect(storedInactProd.product_id).toBe(inactiveProduct.id);
    expect(storedInactCat.product_id).toBe(inactiveCategoryProduct.id);

    // Cart is still empty after unknown & unavailable scans.
    expect(await CartItem.count({ where: { session_id: sessionId } })).toBe(0);

    // 3. First scan of active product -> added (qty 1).
    const firstAdd = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000107', source: 'camera', client_event_id: 'evt-add-1' });
    expect(firstAdd.status).toBe(200);
    expect(firstAdd.body.data.outcome).toBe('added');
    expect(firstAdd.body.data.cart_item).toEqual({
      product_id: activeProduct.id,
      quantity: 1,
      line_total_paisa: 11000
    });

    // 4. Scanning the product's QR code within 3s without confirm_duplicate -> confirm_duplicate.
    const qrDup = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'QR_MILK_1L', source: 'camera', client_event_id: 'evt-dup-qr' });
    expect(qrDup.status).toBe(200);
    expect(qrDup.body.data.outcome).toBe('confirm_duplicate');
    expect(qrDup.body.data.cart_item).toEqual({
      product_id: activeProduct.id,
      quantity: 1,
      line_total_paisa: 11000
    });

    // 5. Same code with confirm_duplicate: true -> added (qty 2), even after live price update.
    await Product.update({ price_paisa: 13500 }, { where: { id: activeProduct.id } });

    const confirmedAdd = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        code: '2000000000107',
        source: 'camera',
        client_event_id: 'evt-add-2',
        confirm_duplicate: true
      });
    expect(confirmedAdd.status).toBe(200);
    expect(confirmedAdd.body.data.outcome).toBe('added');
    expect(confirmedAdd.body.data.product.unit_price_paisa).toBe(13500);
    expect(confirmedAdd.body.data.cart_item).toEqual({
      product_id: activeProduct.id,
      quantity: 2,
      line_total_paisa: 27000
    });

    // 6. Test duplicate window outside 3 seconds using an aged product with an old SQL-inserted added event.
    const { product: agedProduct } = await seedCatalogueProduct({
      sku: 'OUT-AGED-01',
      name: 'Aged Window Oats',
      price_paisa: 5000,
      codes: [{ code: '2000000000404', type: 'barcode' }]
    });

    await CartItem.create({
      session_id: sessionId,
      product_id: agedProduct.id,
      quantity: 1
    });
    await sequelize.query(
      `INSERT INTO "scan_events"
         ("session_id", "client_event_id", "code", "source", "outcome", "product_id", "confirm_duplicate", "created_at")
       VALUES
         (:sessionId, 'evt-sql-aged', '2000000000404', 'camera', 'added', :productId, false, CURRENT_TIMESTAMP - interval '4 seconds');`,
      { replacements: { sessionId, productId: agedProduct.id } }
    );

    const afterWindowScan = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000404', source: 'camera', client_event_id: 'evt-after-window' });
    expect(afterWindowScan.status).toBe(200);
    expect(afterWindowScan.body.data.outcome).toBe('added');
    expect(afterWindowScan.body.data.cart_item.quantity).toBe(2);

    // 7. At 50 units, scanning returns quantity_limit and leaves cart at 50.
    await CartItem.update(
      { quantity: CART_ITEM_MAX_QUANTITY },
      { where: { session_id: sessionId, product_id: activeProduct.id } }
    );
    const limitRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        code: '2000000000107',
        source: 'manual',
        client_event_id: 'evt-qty-limit',
        confirm_duplicate: true
      });
    expect(limitRes.status).toBe(200);
    expect(limitRes.body.data.outcome).toBe('quantity_limit');
    expect(limitRes.body.data.cart_item.quantity).toBe(50);

    const finalItem = await CartItem.findOne({
      where: { session_id: sessionId, product_id: activeProduct.id }
    });
    expect(finalItem.quantity).toBe(50);
  });

  it('replays matching events with current cart quantity even after session state changes, and rejects conflicts without echoing input', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Replay Customer',
      email: 'scan-replay@example.com'
    });
    const { product } = await seedCatalogueProduct({
      sku: 'RPL-001',
      name: 'Replay Tea',
      price_paisa: 6000,
      codes: [{ code: '2000000000503', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    const sessionId = startRes.body.data.session.id;

    // First scan creates event 'evt-rpl-1' -> added, qty 1.
    const scan1 = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-rpl-1' });
    expect(scan1.status).toBe(200);
    expect(scan1.body.data.outcome).toBe('added');
    expect(scan1.body.data.replayed).toBe(false);

    // Second scan bumps quantity to 2.
    const scan2 = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        code: '2000000000503',
        source: 'camera',
        client_event_id: 'evt-rpl-2',
        confirm_duplicate: true
      });
    expect(scan2.status).toBe(200);
    expect(scan2.body.data.cart_item.quantity).toBe(2);

    // Replay evt-rpl-1 -> replayed true, original outcome 'added', CURRENT cart quantity 2.
    const replaySameState = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-rpl-1' });
    expect(replaySameState.status).toBe(200);
    expect(replaySameState.body.data.outcome).toBe('added');
    expect(replaySameState.body.data.replayed).toBe(true);
    expect(replaySameState.body.data.cart_item).toEqual({
      product_id: product.id,
      quantity: 2,
      line_total_paisa: 12000
    });

    // Idempotency conflicts for changed code, source, or confirm_duplicate must NOT echo body values.
    const conflictCases = [
      { code: 'SECRET_OTHER_CODE', source: 'camera', client_event_id: 'evt-rpl-1' },
      { code: '2000000000503', source: 'manual', client_event_id: 'evt-rpl-1' },
      {
        code: '2000000000503',
        source: 'camera',
        client_event_id: 'evt-rpl-1',
        confirm_duplicate: true
      }
    ];
    for (const payload of conflictCases) {
      const conflictRes = await request(app)
        .post(`/api/v1/sessions/${sessionId}/scan`)
        .set('Authorization', `Bearer ${customer.token}`)
        .send(payload);
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(JSON.stringify(conflictRes.body)).not.toContain('SECRET_OTHER_CODE');
      expect(JSON.stringify(conflictRes.body)).not.toContain('2000000000503');
    }

    // Checkout state: new event returns 409 SESSION_NOT_ACTIVE, replay STILL returns 200.
    await ShoppingSession.update({ status: 'checkout' }, { where: { id: sessionId } });
    const checkoutNew = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-new-checkout' });
    expect(checkoutNew.status).toBe(409);
    expect(checkoutNew.body.error.code).toBe('SESSION_NOT_ACTIVE');

    const replayOnCheckout = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-rpl-1' });
    expect(replayOnCheckout.status).toBe(200);
    expect(replayOnCheckout.body.data.outcome).toBe('added');
    expect(replayOnCheckout.body.data.replayed).toBe(true);
    expect(replayOnCheckout.body.data.session.status).toBe('checkout');

    // Cancelled state: replay STILL works; new event returns 409 SESSION_NOT_ACTIVE.
    const cancelRes = await request(app)
      .post(`/api/v1/sessions/${sessionId}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(cancelRes.status).toBe(200);

    const cancelNew = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-new-cancel' });
    expect(cancelNew.status).toBe(409);
    expect(cancelNew.body.error.code).toBe('SESSION_NOT_ACTIVE');

    const replayOnCancelled = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-rpl-1' });
    expect(replayOnCancelled.status).toBe(200);
    expect(replayOnCancelled.body.data.replayed).toBe(true);

    // Expired state (overdue active session): replay succeeds BEFORE expiry transition!
    const customer2 = await createAndLoginUser(app, {
      name: 'Expired Replay Customer',
      email: 'scan-exp-replay@example.com'
    });
    const session2Res = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer2.token}`);
    const session2Id = session2Res.body.data.session.id;

    await request(app)
      .post(`/api/v1/sessions/${session2Id}/scan`)
      .set('Authorization', `Bearer ${customer2.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-exp-1' });

    await sequelize.query(
      `UPDATE "shopping_sessions"
       SET
         "started_at" = CURRENT_TIMESTAMP - interval '3 hours',
         "last_activity_at" = CURRENT_TIMESTAMP - interval '2 hours',
         "expires_at" = CURRENT_TIMESTAMP - interval '1 minute'
       WHERE "id" = :sessionId;`,
      { replacements: { sessionId: session2Id } }
    );

    const replayOverdue = await request(app)
      .post(`/api/v1/sessions/${session2Id}/scan`)
      .set('Authorization', `Bearer ${customer2.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-exp-1' });
    expect(replayOverdue.status).toBe(200);
    expect(replayOverdue.body.data.outcome).toBe('added');
    expect(replayOverdue.body.data.replayed).toBe(true);

    // Now a new scan triggers overdue expiry in a committed transaction and returns 409 SESSION_EXPIRED.
    const expiredNew = await request(app)
      .post(`/api/v1/sessions/${session2Id}/scan`)
      .set('Authorization', `Bearer ${customer2.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-exp-new' });
    expect(expiredNew.status).toBe(409);
    expect(expiredNew.body.error.code).toBe('SESSION_EXPIRED');

    const persistedSession2 = await ShoppingSession.findByPk(session2Id);
    expect(persistedSession2.status).toBe('expired');
    expect(persistedSession2.ended_at).not.toBeNull();

    // Replay AFTER status is already 'expired' still returns 200 without modifying DB.
    const replayAlreadyExpired = await request(app)
      .post(`/api/v1/sessions/${session2Id}/scan`)
      .set('Authorization', `Bearer ${customer2.token}`)
      .send({ code: '2000000000503', source: 'camera', client_event_id: 'evt-exp-1' });
    expect(replayAlreadyExpired.status).toBe(200);
    expect(replayAlreadyExpired.body.data.replayed).toBe(true);
    expect(replayAlreadyExpired.body.data.session.status).toBe('expired');
  });

  it('replays unknown_code and product_unavailable with replayed true, original outcome, and no product or cart_item keys', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Replay Hidden Customer',
      email: 'scan-replay-hidden@example.com'
    });
    await seedCatalogueProduct({
      sku: 'RPL-INACT-01',
      name: 'Replay Inactive Item',
      price_paisa: 7500,
      is_active: false,
      codes: [{ code: '2000000000510', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(startRes.status).toBe(201);
    const sessionId = startRes.body.data.session.id;

    // 1. Replay unknown_code
    const unknownPayload = {
      code: '9999999999001',
      source: 'manual',
      client_event_id: 'evt-rpl-unknown'
    };
    const unknownInitial = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send(unknownPayload);
    expect(unknownInitial.status).toBe(200);
    expect(unknownInitial.body.data.outcome).toBe('unknown_code');
    expect(unknownInitial.body.data.replayed).toBe(false);

    const unknownReplay = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send(unknownPayload);
    expect(unknownReplay.status).toBe(200);
    expect(unknownReplay.body.data.outcome).toBe('unknown_code');
    expect(unknownReplay.body.data.replayed).toBe(true);
    expect(unknownReplay.body.data).not.toHaveProperty('product');
    expect(unknownReplay.body.data).not.toHaveProperty('cart_item');

    // 2. Replay product_unavailable (scan_events stores product_id internally, but replay must not expose product or cart_item)
    const unavailablePayload = {
      code: '2000000000510',
      source: 'camera',
      client_event_id: 'evt-rpl-unavailable'
    };
    const unavailableInitial = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send(unavailablePayload);
    expect(unavailableInitial.status).toBe(200);
    expect(unavailableInitial.body.data.outcome).toBe('product_unavailable');
    expect(unavailableInitial.body.data.replayed).toBe(false);

    const unavailableReplay = await request(app)
      .post(`/api/v1/sessions/${sessionId}/scan`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send(unavailablePayload);
    expect(unavailableReplay.status).toBe(200);
    expect(unavailableReplay.body.data.outcome).toBe('product_unavailable');
    expect(unavailableReplay.body.data.replayed).toBe(true);
    expect(unavailableReplay.body.data).not.toHaveProperty('product');
    expect(unavailableReplay.body.data).not.toHaveProperty('cart_item');
  });

  it('handles 10 concurrent identical repeats, 10 distinct without confirm_duplicate, and 10 distinct with confirm_duplicate', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Concurrency Customer',
      email: 'scan-concurrent@example.com'
    });
    const { product: p1 } = await seedCatalogueProduct({
      sku: 'CONC-01',
      name: 'Conc Repeat Item',
      price_paisa: 1000,
      codes: [{ code: '2000000000602', type: 'barcode' }]
    });
    const { product: p2 } = await seedCatalogueProduct({
      sku: 'CONC-02',
      name: 'Conc Dup Item',
      price_paisa: 2000,
      codes: [{ code: '2000000000701', type: 'barcode' }]
    });
    const { product: p3 } = await seedCatalogueProduct({
      sku: 'CONC-03',
      name: 'Conc Confirm Item',
      price_paisa: 3000,
      codes: [{ code: '2000000000800', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    const sessionId = startRes.body.data.session.id;

    // A. 10 concurrent repeats of one client_event_id
    const repeatResponses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/sessions/${sessionId}/scan`)
          .set('Authorization', `Bearer ${customer.token}`)
          .send({
            code: '2000000000602',
            source: 'camera',
            client_event_id: 'evt-conc-repeat'
          })
      )
    );

    expect(repeatResponses.every((res) => res.status === 200)).toBe(true);
    expect(repeatResponses.filter((res) => res.body.data.replayed === false)).toHaveLength(1);
    expect(repeatResponses.filter((res) => res.body.data.replayed === true)).toHaveLength(9);
    const p1Item = await CartItem.findOne({ where: { session_id: sessionId, product_id: p1.id } });
    expect(p1Item.quantity).toBe(1);
    expect(await ScanEvent.count({ where: { session_id: sessionId, product_id: p1.id } })).toBe(1);

    // B. 10 concurrent distinct scans WITHOUT confirm_duplicate -> 1 added, 9 confirm_duplicate
    const noConfirmResponses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post(`/api/v1/sessions/${sessionId}/scan`)
          .set('Authorization', `Bearer ${customer.token}`)
          .send({
            code: '2000000000701',
            source: 'camera',
            client_event_id: `evt-conc-noconf-${idx}`
          })
      )
    );

    expect(noConfirmResponses.every((res) => res.status === 200)).toBe(true);
    expect(noConfirmResponses.filter((res) => res.body.data.outcome === 'added')).toHaveLength(1);
    expect(
      noConfirmResponses.filter((res) => res.body.data.outcome === 'confirm_duplicate')
    ).toHaveLength(9);
    const p2Item = await CartItem.findOne({ where: { session_id: sessionId, product_id: p2.id } });
    expect(p2Item.quantity).toBe(1);

    // C. 10 concurrent distinct scans WITH confirm_duplicate: true -> qty 10
    const confirmResponses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post(`/api/v1/sessions/${sessionId}/scan`)
          .set('Authorization', `Bearer ${customer.token}`)
          .send({
            code: '2000000000800',
            source: 'camera',
            client_event_id: `evt-conc-conf-${idx}`,
            confirm_duplicate: true
          })
      )
    );

    expect(confirmResponses.every((res) => res.status === 200)).toBe(true);
    expect(confirmResponses.every((res) => res.body.data.outcome === 'added')).toBe(true);
    const p3Item = await CartItem.findOne({ where: { session_id: sessionId, product_id: p3.id } });
    expect(p3Item.quantity).toBe(10);
  });

  it('runs cancel and scan concurrently for 10 rounds without 500s, deadlocks, or post-cancel cart mutations', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'Cancel Race Customer',
      email: 'scan-cancel-race@example.com'
    });
    const { product } = await seedCatalogueProduct({
      sku: 'RACE-01',
      name: 'Race Item',
      price_paisa: 5000,
      codes: [{ code: '2000000000909', type: 'barcode' }]
    });

    for (let round = 0; round < 10; round += 1) {
      const startRes = await request(app)
        .post('/api/v1/sessions')
        .set('Authorization', `Bearer ${customer.token}`);
      expect(startRes.status).toBe(201);
      const sessionId = startRes.body.data.session.id;

      const [cancelRes, scanRes] = await Promise.all([
        request(app)
          .post(`/api/v1/sessions/${sessionId}/cancel`)
          .set('Authorization', `Bearer ${customer.token}`),
        request(app)
          .post(`/api/v1/sessions/${sessionId}/scan`)
          .set('Authorization', `Bearer ${customer.token}`)
          .send({
            code: '2000000000909',
            source: 'camera',
            client_event_id: `evt-race-${round}`
          })
      ]);

      expect(cancelRes.status).toBe(200);
      expect([200, 409]).toContain(scanRes.status);
      if (scanRes.status === 409) {
        expect(scanRes.body.error.code).toBe('SESSION_NOT_ACTIVE');
      }

      const finalSession = await ShoppingSession.findByPk(sessionId);
      expect(finalSession.status).toBe('cancelled');

      const cartItems = await CartItem.findAll({
        where: { session_id: sessionId, product_id: product.id }
      });
      const events = await ScanEvent.findAll({ where: { session_id: sessionId } });

      // Never allow an added event recorded after ended_at, and cart quantity must match added event count.
      const addedEvents = events.filter((event) => event.outcome === 'added');
      expect(cartItems.reduce((sum, item) => sum + item.quantity, 0)).toBe(addedEvents.length);
      for (const event of addedEvents) {
        expect(event.created_at.getTime()).toBeLessThanOrEqual(finalSession.ended_at.getTime());
      }
    }
  });

  it('enforces the 500-event session cap and per-customer 120/min rate limit', async () => {
    const customer1 = await createAndLoginUser(app, {
      name: 'Limit Customer 1',
      email: 'scan-limit-1@example.com'
    });
    const customer2 = await createAndLoginUser(app, {
      name: 'Limit Customer 2',
      email: 'scan-limit-2@example.com'
    });

    const sess1Res = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer1.token}`);
    const session1Id = sess1Res.body.data.session.id;

    // 1. Seed 499 events directly, verify 500th succeeds and 501st returns 429 SCAN_LIMIT_REACHED without writing.
    await ScanEvent.bulkCreate(
      Array.from({ length: SESSION_SCAN_MAX_EVENTS - 1 }, (_, index) => ({
        session_id: session1Id,
        client_event_id: `seed-evt-${index}`,
        code: '9999000011112',
        source: 'manual',
        outcome: 'unknown_code',
        product_id: null,
        confirm_duplicate: false
      }))
    );

    const scan500 = await request(app)
      .post(`/api/v1/sessions/${session1Id}/scan`)
      .set('Authorization', `Bearer ${customer1.token}`)
      .send({ code: '9999000011112', source: 'manual', client_event_id: 'evt-500' });
    expect(scan500.status).toBe(200);

    const scan501 = await request(app)
      .post(`/api/v1/sessions/${session1Id}/scan`)
      .set('Authorization', `Bearer ${customer1.token}`)
      .send({ code: '9999000011112', source: 'manual', client_event_id: 'evt-501' });
    expect(scan501.status).toBe(429);
    expect(scan501.body.error.code).toBe('SCAN_LIMIT_REACHED');
    expect(await ScanEvent.count({ where: { session_id: session1Id } })).toBe(
      SESSION_SCAN_MAX_EVENTS
    );

    // 2. Per-customer rate limit: 120 requests allowed per customer on fresh app, 121st returns 429 RATE_LIMIT_EXCEEDED.
    const sess2Res = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer2.token}`);
    const session2Id = sess2Res.body.data.session.id;

    for (let i = 0; i < 120; i += 1) {
      const res = await request(app)
        .post(`/api/v1/sessions/${session2Id}/scan`)
        .set('Authorization', `Bearer ${customer2.token}`)
        .send({ code: '9999000022229', source: 'camera', client_event_id: `rl-${i}` });
      expect(res.status).toBe(200);
    }

    const rateLimited = await request(app)
      .post(`/api/v1/sessions/${session2Id}/scan`)
      .set('Authorization', `Bearer ${customer2.token}`)
      .send({ code: '9999000022229', source: 'camera', client_event_id: 'rl-121' });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // Customer 1 is still allowed under their own customer key (and replay on session1 succeeds cleanly).
    const customer1Allowed = await request(app)
      .post(`/api/v1/sessions/${session1Id}/scan`)
      .set('Authorization', `Bearer ${customer1.token}`)
      .send({ code: '9999000011112', source: 'manual', client_event_id: 'evt-500' });
    expect(customer1Allowed.status).toBe(200);
    expect(customer1Allowed.body.data.replayed).toBe(true);
  });

  it('enforces DB constraints, blocks UPDATE/DELETE on scan_events, and supports migration down then up', async () => {
    const customer = await createAndLoginUser(app, {
      name: 'DB Constraint Customer',
      email: 'scan-db@example.com'
    });
    const { product } = await seedCatalogueProduct({
      sku: 'DB-CHK-01',
      name: 'DB Check Item',
      price_paisa: 1500,
      codes: [{ code: '2000000000992', type: 'barcode' }]
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    const sessionId = startRes.body.data.session.id;

    // cart_items quantity bounds (0 and 51) rejected by PostgreSQL CHECK
    for (const invalidQty of [0, 51]) {
      await expectConstraintRejection(
        sequelize.query(
          `INSERT INTO "cart_items" ("session_id", "product_id", "quantity")
           VALUES (:sessionId, :productId, :qty);`,
          { replacements: { sessionId, productId: product.id, qty: invalidQty } }
        ),
        'cart_items_quantity_check'
      );
    }

    // Invalid outcome rejected by PostgreSQL CHECK
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "scan_events" ("session_id", "client_event_id", "code", "source", "outcome")
         VALUES (:sessionId, 'raw-bad-out', '2000000000992', 'camera', 'hacked_outcome');`,
        { replacements: { sessionId } }
      ),
      'scan_events_outcome_check'
    );

    // Invalid source rejected by PostgreSQL CHECK
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "scan_events" ("session_id", "client_event_id", "code", "source", "outcome")
         VALUES (:sessionId, 'raw-bad-src', '2000000000992', 'rfid', 'unknown_code');`,
        { replacements: { sessionId } }
      ),
      'scan_events_source_check'
    );

    // Control characters in code rejected by PostgreSQL CHECK
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "scan_events" ("session_id", "client_event_id", "code", "source", "outcome")
         VALUES (:sessionId, 'raw-bad-code', E'1234\\n5678', 'manual', 'unknown_code');`,
        { replacements: { sessionId } }
      ),
      'scan_events_code_check'
    );

    // Insert valid event + duplicate client_event_id rejected by unique index
    await sequelize.query(
      `INSERT INTO "scan_events" ("session_id", "client_event_id", "code", "source", "outcome", "product_id")
       VALUES (:sessionId, 'raw-dup-id', '2000000000992', 'camera', 'added', :productId);`,
      { replacements: { sessionId, productId: product.id } }
    );
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "scan_events" ("session_id", "client_event_id", "code", "source", "outcome", "product_id")
         VALUES (:sessionId, 'raw-dup-id', '2000000000992', 'camera', 'added', :productId);`,
        { replacements: { sessionId, productId: product.id } }
      ),
      'scan_events_session_client_event_unique'
    );

    // Append-only trigger blocks UPDATE and DELETE on scan_events
    await expect(
      sequelize.query(
        `UPDATE "scan_events" SET "outcome" = 'unknown_code' WHERE "session_id" = :sessionId;`,
        { replacements: { sessionId } }
      )
    ).rejects.toThrow(/scan_events is append-only/);

    await expect(
      sequelize.query(`DELETE FROM "scan_events" WHERE "session_id" = :sessionId;`, {
        replacements: { sessionId }
      })
    ).rejects.toThrow(/scan_events is append-only/);

    // Migration down then up works even with rows present (on _test database only)
    const queryInterface = sequelize.getQueryInterface();
    const Sequelize = sequelize.constructor;
    await CartItem.create({ session_id: sessionId, product_id: product.id, quantity: 1 });

    await scanEventsMigration.down(queryInterface, Sequelize);
    await cartItemsMigration.down(queryInterface, Sequelize);
    await cartItemsMigration.up(queryInterface, Sequelize);
    await scanEventsMigration.up(queryInterface, Sequelize);

    expect(await CartItem.count()).toBe(0);
    expect(await ScanEvent.count()).toBe(0);
  });
});
