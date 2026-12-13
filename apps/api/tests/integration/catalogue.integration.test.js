import { createRequire } from 'node:module';
import argon2 from 'argon2';
import { DatabaseError, UniqueConstraintError } from 'sequelize';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { sequelize } from '../../src/db/index.js';
import { ARGON2_OPTIONS } from '../../src/modules/auth/auth.service.js';
import { Category } from '../../src/modules/catalogue/category.model.js';
import { Product } from '../../src/modules/catalogue/product.model.js';
import { ProductCode } from '../../src/modules/catalogue/productCode.model.js';
import { User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');
const devCatalogueSeeder = require('../../src/db/seeders/20261212000001-dev-catalogue.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

function isValidEan13With200Prefix(code) {
  if (!/^200\d{10}$/.test(code)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(code[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  return Number(code[12]) === expectedCheck;
}

async function createUserAndToken(app, { name, email, password, role }) {
  const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);
  await User.create({
    name,
    email,
    password_hash: passwordHash,
    role,
    is_active: true
  });

  const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
  expect(loginRes.status).toBe(200);
  return loginRes.body.data.accessToken;
}

async function expectRejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject, but it resolved.');
}

describe('Catalogue API, DB constraints, and dev seeder (integration)', () => {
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

  it('enforces admin-only write access and prevents hard deletes', async () => {
    const app = createApp();
    const customerToken = await createUserAndToken(app, {
      name: 'Customer',
      email: 'cat-cust@example.com',
      password: 'Password123!',
      role: 'customer'
    });
    const staffToken = await createUserAndToken(app, {
      name: 'Staff',
      email: 'cat-staff@example.com',
      password: 'Password123!',
      role: 'staff'
    });
    const adminToken = await createUserAndToken(app, {
      name: 'Admin',
      email: 'cat-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    // Unauthenticated, customer, and staff cannot create categories or products.
    for (const token of [null, customerToken, staffToken]) {
      const req = request(app).post('/api/v1/categories').send({ name: 'Beverages' });
      if (token) req.set('Authorization', `Bearer ${token}`);
      const res = await req;
      expect(res.status).toBe(token ? 403 : 401);
      expect(res.body.error.code).toBe(token ? 'FORBIDDEN' : 'UNAUTHORIZED');
    }

    const catRes = await request(app)
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Beverages' });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.data.category.id;

    const prodPayload = {
      category_id: categoryId,
      sku: 'bev-001',
      name: 'Sparkling Water',
      price_paisa: 7500,
      weight_grams: 500,
      codes: [{ code: '2001000000012', type: 'barcode' }]
    };

    for (const token of [null, customerToken, staffToken]) {
      const req = request(app).post('/api/v1/products').send(prodPayload);
      if (token) req.set('Authorization', `Bearer ${token}`);
      const res = await req;
      expect(res.status).toBe(token ? 403 : 401);
    }

    const prodRes = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(prodPayload);
    expect(prodRes.status).toBe(201);
    expect(prodRes.body.data.product.sku).toBe('BEV-001');
    const productId = prodRes.body.data.product.id;

    // Non-admins cannot update or request include_inactive.
    for (const token of [customerToken, staffToken]) {
      const patchRes = await request(app)
        .patch(`/api/v1/products/${productId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ is_active: false });
      expect(patchRes.status).toBe(403);
      expect(patchRes.body.error.code).toBe('FORBIDDEN');

      const inactiveList = await request(app)
        .get('/api/v1/products?include_inactive=true')
        .set('Authorization', `Bearer ${token}`);
      expect(inactiveList.status).toBe(403);
      expect(inactiveList.body.error.code).toBe('FORBIDDEN');
    }

    const anonInactiveList = await request(app).get('/api/v1/categories?include_inactive=true');
    expect(anonInactiveList.status).toBe(403);
    expect(anonInactiveList.body.error.code).toBe('FORBIDDEN');

    // No hard-delete routes exist.
    expect(
      (
        await request(app)
          .delete(`/api/v1/categories/${categoryId}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v1/products/${productId}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(404);
  });

  it('requires BOTH product and category to be active for non-admins across list, detail, and code lookup', async () => {
    const app = createApp();
    const customerToken = await createUserAndToken(app, {
      name: 'Customer',
      email: 'vis-cust@example.com',
      password: 'Password123!',
      role: 'customer'
    });
    const adminToken = await createUserAndToken(app, {
      name: 'Admin',
      email: 'vis-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    const catA = await Category.create({ name: 'Active Cat', is_active: true });
    const catB = await Category.create({ name: 'Inactive Cat', is_active: false });

    const prodActiveInActive = await Product.create({
      category_id: catA.id,
      sku: 'VIS-1',
      name: 'Visible Product',
      price_paisa: 1000,
      weight_grams: 100,
      is_active: true
    });
    await ProductCode.create({
      product_id: prodActiveInActive.id,
      code: '2001000000012',
      type: 'barcode'
    });

    const prodInactiveInActive = await Product.create({
      category_id: catA.id,
      sku: 'VIS-2',
      name: 'Inactive Product',
      price_paisa: 1000,
      weight_grams: 100,
      is_active: false
    });
    await ProductCode.create({
      product_id: prodInactiveInActive.id,
      code: '2001000000029',
      type: 'barcode'
    });

    const prodActiveInInactiveCat = await Product.create({
      category_id: catB.id,
      sku: 'VIS-3',
      name: 'Orphaned Active Product',
      price_paisa: 1000,
      weight_grams: 100,
      is_active: true
    });
    await ProductCode.create({
      product_id: prodActiveInInactiveCat.id,
      code: 'qr-inactive-cat',
      type: 'qr'
    });

    // Non-admin list, detail, and code lookup see ONLY prodActiveInActive.
    const anonList = await request(app).get('/api/v1/products');
    expect(anonList.status).toBe(200);
    expect(anonList.body.data.items.map((item) => item.id)).toEqual([prodActiveInActive.id]);

    const custList = await request(app)
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custList.status).toBe(200);
    expect(custList.body.data.items.map((item) => item.id)).toEqual([prodActiveInActive.id]);

    // Inactive product in active category -> 404 on detail & code lookup.
    expect((await request(app).get(`/api/v1/products/${prodInactiveInActive.id}`)).status).toBe(
      404
    );
    expect((await request(app).get('/api/v1/products/code/2001000000029')).status).toBe(404);

    // Active product in INACTIVE category -> 404 on detail & code lookup (for non-admin AND code lookup).
    expect(
      (
        await request(app)
          .get(`/api/v1/products/${prodActiveInInactiveCat.id}`)
          .set('Authorization', `Bearer ${customerToken}`)
      ).status
    ).toBe(404);
    expect((await request(app).get('/api/v1/products/code/qr-inactive-cat')).status).toBe(404);
    expect(
      (
        await request(app)
          .get('/api/v1/products/code/qr-inactive-cat')
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(404);

    // Inactive category detail hidden from non-admins, visible to admin.
    expect((await request(app).get(`/api/v1/categories/${catB.id}`)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/v1/categories/${catB.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(200);

    // Admin with include_inactive=true sees all 3 products and all 2 categories.
    const adminProdList = await request(app)
      .get('/api/v1/products?include_inactive=true')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminProdList.status).toBe(200);
    expect(adminProdList.body.data.items).toHaveLength(3);

    const adminCatList = await request(app)
      .get('/api/v1/categories?include_inactive=true')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminCatList.status).toBe(200);
    expect(adminCatList.body.data.items).toHaveLength(2);

    // Code lookup works for active product in active category (barcode and QR).
    const codeHit = await request(app).get('/api/v1/products/code/2001000000012');
    expect(codeHit.status).toBe(200);
    expect(codeHit.body.data.product.id).toBe(prodActiveInActive.id);
  });

  it('supports pagination (max 100), stable ordering (name, id), category filter, and escaped case-insensitive search', async () => {
    const app = createApp();
    const cat1 = await Category.create({ name: 'Beverages' });
    const cat2 = await Category.create({ name: 'Snacks' });

    const pSameA = await Product.create({
      category_id: cat1.id,
      sku: 'ORD-1',
      name: '100% Pure Juice',
      price_paisa: 1000,
      weight_grams: 100
    });
    const pSameB = await Product.create({
      category_id: cat1.id,
      sku: 'ORD-2',
      name: '100% Pure Juice',
      price_paisa: 1200,
      weight_grams: 120
    });
    const pUnderscore = await Product.create({
      category_id: cat2.id,
      sku: 'ORD-3',
      name: 'Item_Special',
      price_paisa: 1500,
      weight_grams: 150
    });
    await Product.create({
      category_id: cat2.id,
      sku: 'ORD-4',
      name: 'ItemXSpecial',
      price_paisa: 1500,
      weight_grams: 150
    });

    // Limit > 100 rejected.
    const badLimit = await request(app).get('/api/v1/products?limit=101');
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.code).toBe('VALIDATION_ERROR');

    const badCatLimit = await request(app).get('/api/v1/categories?limit=101');
    expect(badCatLimit.status).toBe(400);
    expect(badCatLimit.body.error.code).toBe('VALIDATION_ERROR');

    // Stable ordering by name, then id.
    const expectedSameOrder = [pSameA.id, pSameB.id].sort();
    const listAll = await request(app).get('/api/v1/products?limit=2&page=1');
    expect(listAll.status).toBe(200);
    expect(listAll.body.data.items.map((p) => p.id)).toEqual(expectedSameOrder);
    expect(listAll.body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 4,
      total_pages: 2
    });

    // Case-insensitive search + escaped LIKE wildcards ('%' and '_').
    const percentSearch = await request(app).get('/api/v1/products?search=%25');
    expect(percentSearch.status).toBe(200);
    expect(percentSearch.body.data.items).toHaveLength(2);
    expect(percentSearch.body.data.items.every((item) => item.name.includes('%'))).toBe(true);

    const underscoreSearch = await request(app).get('/api/v1/products?search=_');
    expect(underscoreSearch.status).toBe(200);
    expect(underscoreSearch.body.data.items.map((item) => item.id)).toEqual([pUnderscore.id]);

    const caseInsensitive = await request(app).get('/api/v1/products?search=PURE%20juice');
    expect(caseInsensitive.status).toBe(200);
    expect(caseInsensitive.body.data.items).toHaveLength(2);

    // Category filter.
    const filtered = await request(app).get(`/api/v1/products?category_id=${cat2.id}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items).toHaveLength(2);
    expect(new Set(filtered.body.data.items.map((item) => item.name))).toEqual(
      new Set(['Item_Special', 'ItemXSpecial'])
    );
  });

  it('validates code counts (1..5), barcode/QR formats, max limits, and prevents removing all codes on update', async () => {
    const app = createApp();
    const adminToken = await createUserAndToken(app, {
      name: 'Admin',
      email: 'val-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const cat = await Category.create({ name: 'Bakery' });

    const invalidCases = [
      { codes: [] }, // 0 codes
      {
        codes: Array.from({ length: 6 }, (_, i) => ({
          code: `20010000000${i}0`,
          type: 'barcode'
        }))
      }, // > 5 codes
      { codes: [{ code: '1234567', type: 'barcode' }] }, // < 8 digits
      { codes: [{ code: '123456789012345', type: 'barcode' }] }, // > 14 digits
      { codes: [{ code: '20010000abcd', type: 'barcode' }] }, // non-digit barcode
      { codes: [{ code: 'bad qr/value?', type: 'qr' }] }, // non-URL-safe QR
      {
        codes: [
          { code: '2001000000012', type: 'barcode' },
          { code: '2001000000012', type: 'barcode' }
        ]
      }, // duplicate code in array
      { price_paisa: 0 },
      { price_paisa: 100_000_001 },
      { weight_grams: 0 },
      { weight_grams: 1_000_001 },
      { name: 'x'.repeat(161) },
      { description: 'x'.repeat(2001) }
    ];

    for (const override of invalidCases) {
      const res = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          category_id: cat.id,
          sku: 'BAK-001',
          name: 'Bread',
          description: 'Fresh loaf',
          price_paisa: 9000,
          weight_grams: 400,
          codes: [{ code: '2001000000012', type: 'barcode' }],
          ...override
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    // Create valid product with barcode + QR code.
    const created = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category_id: cat.id,
        sku: 'bak-001',
        name: 'Bread',
        price_paisa: 9000,
        weight_grams: 400,
        codes: [
          { code: '2001000000012', type: 'barcode' },
          { code: 'proto-qr_item.1~a', type: 'qr' }
        ]
      });
    expect(created.status).toBe(201);
    const productId = created.body.data.product.id;

    // QR lookup works.
    const qrLookup = await request(app).get('/api/v1/products/code/proto-qr_item.1~a');
    expect(qrLookup.status).toBe(200);
    expect(qrLookup.body.data.product.id).toBe(productId);

    // Update cannot remove all codes.
    const emptyUpdate = await request(app)
      .patch(`/api/v1/products/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ codes: [] });
    expect(emptyUpdate.status).toBe(400);
    expect(emptyUpdate.body.error.code).toBe('VALIDATION_ERROR');

    // Deactivate product via PATCH.
    const deactivate = await request(app)
      .patch(`/api/v1/products/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false });
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.data.product.is_active).toBe(false);
  });

  it('returns 409 for case-insensitive duplicates and concurrent duplicates, and rolls back product on code failure', async () => {
    const app = createApp();
    const adminToken = await createUserAndToken(app, {
      name: 'Admin',
      email: 'dup-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    // Concurrent duplicate category creation (case-insensitive).
    const [catA, catB] = await Promise.all([
      request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Dairy' }),
      request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'dairy' })
    ]);
    expect([catA.status, catB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const catConflict = catA.status === 409 ? catA : catB;
    expect(catConflict.body.error.code).toBe('CATEGORY_ALREADY_EXISTS');
    const categoryId = (catA.status === 201 ? catA : catB).body.data.category.id;

    // Concurrent duplicate SKU creation (case-insensitive).
    const [skuA, skuB] = await Promise.all([
      request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          category_id: categoryId,
          sku: 'dai-001',
          name: 'Milk 1',
          price_paisa: 8000,
          weight_grams: 500,
          codes: [{ code: '2001000000012', type: 'barcode' }]
        }),
      request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          category_id: categoryId,
          sku: 'DAI-001',
          name: 'Milk 2',
          price_paisa: 8000,
          weight_grams: 500,
          codes: [{ code: '2001000000029', type: 'barcode' }]
        })
    ]);
    expect([skuA.status, skuB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const skuConflict = skuA.status === 409 ? skuA : skuB;
    expect(skuConflict.body.error.code).toBe('SKU_ALREADY_EXISTS');

    // Concurrent duplicate code creation.
    const [codeA, codeB] = await Promise.all([
      request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          category_id: categoryId,
          sku: 'DAI-002',
          name: 'Cheese 1',
          price_paisa: 15000,
          weight_grams: 200,
          codes: [{ code: '2001000000036', type: 'barcode' }]
        }),
      request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          category_id: categoryId,
          sku: 'DAI-003',
          name: 'Cheese 2',
          price_paisa: 15000,
          weight_grams: 200,
          codes: [{ code: '2001000000036', type: 'barcode' }]
        })
    ]);
    expect([codeA.status, codeB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const codeConflict = codeA.status === 409 ? codeA : codeB;
    expect(codeConflict.body.error.code).toBe('CODE_ALREADY_EXISTS');

    // Transaction rollback: creating a product whose 2nd code duplicates an existing code must NOT leave a product row.
    const countBefore = await Product.count();
    const rollbackRes = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category_id: categoryId,
        sku: 'DAI-ROLLBACK-001',
        name: 'Rollback Butter',
        price_paisa: 20000,
        weight_grams: 250,
        codes: [
          { code: '2001000000098', type: 'barcode' },
          { code: '2001000000036', type: 'barcode' } // already used
        ]
      });
    expect(rollbackRes.status).toBe(409);
    expect(rollbackRes.body.error.code).toBe('CODE_ALREADY_EXISTS');
    expect(await Product.count()).toBe(countBefore);
    expect(await ProductCode.findOne({ where: { code: '2001000000098' } })).toBeNull();
  });

  it('enforces database CHECK and UNIQUE constraints via raw SQL', async () => {
    const cat = await Category.create({ name: 'Grains' });
    const prod = await Product.create({
      category_id: cat.id,
      sku: 'GRN-001',
      name: 'Rice',
      price_paisa: 10000,
      weight_grams: 1000
    });

    const dupCatErr = await expectRejection(
      sequelize.query(`INSERT INTO "categories" ("name") VALUES ('grains');`)
    );
    expect(dupCatErr).toBeInstanceOf(UniqueConstraintError);
    expect(dupCatErr.original?.constraint).toBe('categories_name_lower_unique');

    const blankCatErr = await expectRejection(
      sequelize.query(`INSERT INTO "categories" ("name") VALUES ('\t ');`)
    );
    expect(blankCatErr).toBeInstanceOf(DatabaseError);
    expect(blankCatErr.original?.constraint).toBe('categories_name_non_blank');

    const lowerSkuErr = await expectRejection(
      sequelize.query(
        `INSERT INTO "products" ("category_id", "sku", "name", "price_paisa", "weight_grams")
         VALUES ($1, 'grn-002', 'Oats', 5000, 500);`,
        { bind: [cat.id] }
      )
    );
    expect(lowerSkuErr).toBeInstanceOf(DatabaseError);
    expect(lowerSkuErr.original?.constraint).toBe('products_sku_uppercase');

    const zeroPriceErr = await expectRejection(
      sequelize.query(
        `INSERT INTO "products" ("category_id", "sku", "name", "price_paisa", "weight_grams")
         VALUES ($1, 'GRN-003', 'Oats', 0, 500);`,
        { bind: [cat.id] }
      )
    );
    expect(zeroPriceErr).toBeInstanceOf(DatabaseError);
    expect(zeroPriceErr.original?.constraint).toBe('products_price_paisa_positive');

    const zeroWeightErr = await expectRejection(
      sequelize.query(
        `INSERT INTO "products" ("category_id", "sku", "name", "price_paisa", "weight_grams")
         VALUES ($1, 'GRN-004', 'Oats', 5000, -10);`,
        { bind: [cat.id] }
      )
    );
    expect(zeroWeightErr).toBeInstanceOf(DatabaseError);
    expect(zeroWeightErr.original?.constraint).toBe('products_weight_grams_positive');

    const badBarcodeErr = await expectRejection(
      sequelize.query(
        `INSERT INTO "product_codes" ("product_id", "code", "type")
         VALUES ($1, '123', 'barcode');`,
        { bind: [prod.id] }
      )
    );
    expect(badBarcodeErr).toBeInstanceOf(DatabaseError);
    expect(badBarcodeErr.original?.constraint).toBe('product_codes_type_format');
  });

  it('seeder refuses NODE_ENV=production before writing, is repeatable, and undo removes only seeded records', async () => {
    const queryInterface = sequelize.getQueryInterface();
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const querySpy = vi.spyOn(sequelize, 'query');

    try {
      await expect(devCatalogueSeeder.up(queryInterface)).rejects.toThrow(
        'Refusing to run development catalogue seeder in production'
      );
      await expect(devCatalogueSeeder.down(queryInterface)).rejects.toThrow(
        'Refusing to run development catalogue seeder in production'
      );
      expect(querySpy).not.toHaveBeenCalled();
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
      querySpy.mockRestore();
    }

    // Run seeder twice (repeatable).
    await devCatalogueSeeder.up(queryInterface);
    await devCatalogueSeeder.up(queryInterface);

    expect(await Category.count()).toBe(4);
    expect(await Product.count()).toBe(20);

    const barcodeRows = await ProductCode.findAll({ where: { type: 'barcode' } });
    expect(barcodeRows).toHaveLength(20);
    for (const row of barcodeRows) {
      expect(isValidEan13With200Prefix(row.code)).toBe(true);
    }

    // Admin creates a custom category and a custom product inside a seeded category.
    const adminCategory = await Category.create({ name: 'Admin Custom Category' });
    const seededBev = await Category.findOne({ where: { name: 'Prototype Beverages' } });
    const adminProdInAdminCat = await Product.create({
      category_id: adminCategory.id,
      sku: 'ADMIN-OWN-001',
      name: 'Admin Own Product',
      price_paisa: 5000,
      weight_grams: 100
    });
    const adminProdInSeededCat = await Product.create({
      category_id: seededBev.id,
      sku: 'ADMIN-IN-SEED-001',
      name: 'Admin Product In Seeded Category',
      price_paisa: 7500,
      weight_grams: 200
    });

    // Undo seeder -> removes 20 seeded products and empty seeded categories, preserves admin records.
    await devCatalogueSeeder.down(queryInterface);

    const remainingProducts = await Product.findAll({ order: [['sku', 'ASC']] });
    expect(remainingProducts.map((p) => p.id)).toEqual([
      adminProdInSeededCat.id,
      adminProdInAdminCat.id
    ]);

    const remainingCategories = await Category.findAll({ order: [['name', 'ASC']] });
    expect(remainingCategories.map((c) => c.name)).toEqual([
      'Admin Custom Category',
      'Prototype Beverages'
    ]);
  });

  it('serializes concurrent PATCH code replacements so only one set of codes remains (12 rounds)', async () => {
    const app = createApp();
    const adminToken = await createUserAndToken(app, {
      name: 'Concurrency Admin',
      email: 'conc-patch-admin@example.com',
      password: 'Password123!',
      role: 'admin'
    });
    const cat = await Category.create({ name: 'Concurrent Patch Cat' });

    const created = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category_id: cat.id,
        sku: 'CONC-PATCH-001',
        name: 'Concurrent Patch Product',
        price_paisa: 5000,
        weight_grams: 100,
        codes: [{ code: '2009000000010', type: 'barcode' }]
      });
    expect(created.status).toBe(201);
    const productId = created.body.data.product.id;

    for (let round = 0; round < 12; round += 1) {
      const roundPrefix = String(round).padStart(2, '0');
      const setA = Array.from({ length: 5 }, (_, i) => `2004${roundPrefix}00000${i}`).sort();
      const setB = Array.from({ length: 5 }, (_, i) => `2005${roundPrefix}00000${i}`).sort();

      const [resA, resB] = await Promise.all([
        request(app)
          .patch(`/api/v1/products/${productId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ codes: setA.map((code) => ({ code, type: 'barcode' })) }),
        request(app)
          .patch(`/api/v1/products/${productId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ codes: setB.map((code) => ({ code, type: 'barcode' })) })
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const stored = await ProductCode.findAll({
        where: { product_id: productId },
        order: [['code', 'ASC']]
      });
      const storedCodes = stored.map((row) => row.code);
      const matchesA = JSON.stringify(storedCodes) === JSON.stringify(setA);
      const matchesB = JSON.stringify(storedCodes) === JSON.stringify(setB);

      expect(storedCodes).toHaveLength(5);
      expect(matchesA || matchesB).toBe(true);
    }
  }, 15_000);
});
