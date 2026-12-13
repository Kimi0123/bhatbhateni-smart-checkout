'use strict';

function assertNotProduction(queryInterface) {
  if (
    process.env.NODE_ENV === 'production' ||
    queryInterface.sequelize.options?.env === 'production'
  ) {
    throw new Error('Refusing to run development catalogue seeder in production.');
  }
}

function makeEan13(twelveDigits) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(twelveDigits[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${twelveDigits}${checkDigit}`;
}

const SEED_CATEGORIES = [
  'Prototype Beverages',
  'Prototype Dry Goods',
  'Prototype Bakery',
  'Prototype Household'
];

const SEED_PRODUCTS = [
  {
    category: 'Prototype Beverages',
    sku: 'PROTO-BEV-001',
    name: 'Prototype Sparkling Water 500ml',
    description: 'Invented carbonated spring water sample.',
    price_paisa: 6500,
    weight_grams: 530,
    codes: [
      { code: makeEan13('200100000001'), type: 'barcode' },
      { code: 'proto-qr-bev-001', type: 'qr' }
    ]
  },
  {
    category: 'Prototype Beverages',
    sku: 'PROTO-BEV-002',
    name: 'Prototype Green Tea Bottle 350ml',
    description: 'Invented unsweetened green tea sample.',
    price_paisa: 8500,
    weight_grams: 380,
    codes: [{ code: makeEan13('200100000002'), type: 'barcode' }]
  },
  {
    category: 'Prototype Beverages',
    sku: 'PROTO-BEV-003',
    name: 'Prototype Citrus Juice 1L',
    description: 'Invented 100% citrus blend sample.',
    price_paisa: 24000,
    weight_grams: 1050,
    codes: [
      { code: makeEan13('200100000003'), type: 'barcode' },
      { code: 'proto-qr-bev-003', type: 'qr' }
    ]
  },
  {
    category: 'Prototype Beverages',
    sku: 'PROTO-BEV-004',
    name: 'Prototype Cold Brew Coffee 250ml',
    description: 'Invented ready-to-drink coffee sample.',
    price_paisa: 15000,
    weight_grams: 280,
    codes: [{ code: makeEan13('200100000004'), type: 'barcode' }]
  },
  {
    category: 'Prototype Beverages',
    sku: 'PROTO-BEV-005',
    name: 'Prototype Oat Drink 1L',
    description: 'Invented plant-based oat drink sample.',
    price_paisa: 29500,
    weight_grams: 1040,
    codes: [{ code: makeEan13('200100000005'), type: 'barcode' }]
  },
  {
    category: 'Prototype Dry Goods',
    sku: 'PROTO-DRY-001',
    name: 'Prototype Long Grain Rice 1kg',
    description: 'Invented white grain sample pack.',
    price_paisa: 19000,
    weight_grams: 1015,
    codes: [
      { code: makeEan13('200100000006'), type: 'barcode' },
      { code: 'proto-qr-dry-001', type: 'qr' }
    ]
  },
  {
    category: 'Prototype Dry Goods',
    sku: 'PROTO-DRY-002',
    name: 'Prototype Red Lentils 500g',
    description: 'Invented split lentil sample pack.',
    price_paisa: 12500,
    weight_grams: 510,
    codes: [{ code: makeEan13('200100000007'), type: 'barcode' }]
  },
  {
    category: 'Prototype Dry Goods',
    sku: 'PROTO-DRY-003',
    name: 'Prototype Rolled Oats 400g',
    description: 'Invented breakfast oats sample box.',
    price_paisa: 17500,
    weight_grams: 430,
    codes: [{ code: makeEan13('200100000008'), type: 'barcode' }]
  },
  {
    category: 'Prototype Dry Goods',
    sku: 'PROTO-DRY-004',
    name: 'Prototype Durum Pasta 500g',
    description: 'Invented spiral pasta sample pack.',
    price_paisa: 16000,
    weight_grams: 515,
    codes: [{ code: makeEan13('200100000009'), type: 'barcode' }]
  },
  {
    category: 'Prototype Dry Goods',
    sku: 'PROTO-DRY-005',
    name: 'Prototype Sea Salt 500g',
    description: 'Invented fine crystal salt sample.',
    price_paisa: 5500,
    weight_grams: 510,
    codes: [{ code: makeEan13('200100000010'), type: 'barcode' }]
  },
  {
    category: 'Prototype Bakery',
    sku: 'PROTO-BAK-001',
    name: 'Prototype Wholemeal Loaf 400g',
    description: 'Invented sliced bread sample.',
    price_paisa: 9500,
    weight_grams: 410,
    codes: [{ code: makeEan13('200100000011'), type: 'barcode' }]
  },
  {
    category: 'Prototype Bakery',
    sku: 'PROTO-BAK-002',
    name: 'Prototype Seeded Crackers 200g',
    description: 'Invented savoury cracker sample box.',
    price_paisa: 13500,
    weight_grams: 225,
    codes: [{ code: makeEan13('200100000012'), type: 'barcode' }]
  },
  {
    category: 'Prototype Bakery',
    sku: 'PROTO-BAK-003',
    name: 'Prototype Plain Bagels 4-Pack',
    description: 'Invented bakery bagel sample pack.',
    price_paisa: 18000,
    weight_grams: 360,
    codes: [{ code: makeEan13('200100000013'), type: 'barcode' }]
  },
  {
    category: 'Prototype Bakery',
    sku: 'PROTO-BAK-004',
    name: 'Prototype Oat Cookies 150g',
    description: 'Invented baked biscuit sample pack.',
    price_paisa: 11000,
    weight_grams: 165,
    codes: [
      { code: makeEan13('200100000014'), type: 'barcode' },
      { code: 'proto-qr-bak-004', type: 'qr' }
    ]
  },
  {
    category: 'Prototype Bakery',
    sku: 'PROTO-BAK-005',
    name: 'Prototype Breadsticks 125g',
    description: 'Invented crisp breadstick sample.',
    price_paisa: 8900,
    weight_grams: 140,
    codes: [{ code: makeEan13('200100000015'), type: 'barcode' }]
  },
  {
    category: 'Prototype Household',
    sku: 'PROTO-HOU-001',
    name: 'Prototype Dish Soap 500ml',
    description: 'Invented liquid dish cleanser sample.',
    price_paisa: 21000,
    weight_grams: 545,
    codes: [{ code: makeEan13('200100000016'), type: 'barcode' }]
  },
  {
    category: 'Prototype Household',
    sku: 'PROTO-HOU-002',
    name: 'Prototype Paper Towels 2-Roll',
    description: 'Invented absorbent paper roll sample.',
    price_paisa: 22500,
    weight_grams: 340,
    codes: [{ code: makeEan13('200100000017'), type: 'barcode' }]
  },
  {
    category: 'Prototype Household',
    sku: 'PROTO-HOU-003',
    name: 'Prototype Laundry Pods 18ct',
    description: 'Invented detergent pod sample box.',
    price_paisa: 49000,
    weight_grams: 450,
    codes: [
      { code: makeEan13('200100000018'), type: 'barcode' },
      { code: 'proto-qr-hou-003', type: 'qr' }
    ]
  },
  {
    category: 'Prototype Household',
    sku: 'PROTO-HOU-004',
    name: 'Prototype Scrub Sponges 3-Pack',
    description: 'Invented kitchen sponge sample pack.',
    price_paisa: 14500,
    weight_grams: 95,
    codes: [{ code: makeEan13('200100000019'), type: 'barcode' }]
  },
  {
    category: 'Prototype Household',
    sku: 'PROTO-HOU-005',
    name: 'Prototype Surface Spray 500ml',
    description: 'Invented multi-surface spray sample.',
    price_paisa: 26000,
    weight_grams: 550,
    codes: [{ code: makeEan13('200100000020'), type: 'barcode' }]
  }
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    assertNotProduction(queryInterface);

    await queryInterface.sequelize.transaction(async (transaction) => {
      const categoryIds = new Map();

      for (const categoryName of SEED_CATEGORIES) {
        const [existingCategories] = await queryInterface.sequelize.query(
          'SELECT "id" FROM "categories" WHERE LOWER("name") = LOWER(:name) LIMIT 1;',
          { replacements: { name: categoryName }, transaction }
        );

        if (existingCategories.length > 0) {
          categoryIds.set(categoryName, existingCategories[0].id);
        } else {
          const [inserted] = await queryInterface.sequelize.query(
            `INSERT INTO "categories" ("name", "is_active")
             VALUES (:name, true)
             RETURNING "id";`,
            { replacements: { name: categoryName }, transaction }
          );
          categoryIds.set(categoryName, inserted[0].id);
        }
      }

      for (const item of SEED_PRODUCTS) {
        const [existingProducts] = await queryInterface.sequelize.query(
          'SELECT "id" FROM "products" WHERE UPPER("sku") = UPPER(:sku) LIMIT 1;',
          { replacements: { sku: item.sku }, transaction }
        );

        let productId;
        if (existingProducts.length > 0) {
          productId = existingProducts[0].id;
        } else {
          const [insertedProduct] = await queryInterface.sequelize.query(
            `INSERT INTO "products" ("category_id", "sku", "name", "description", "price_paisa", "weight_grams", "is_active")
             VALUES (:categoryId, :sku, :name, :description, :pricePaisa, :weightGrams, true)
             RETURNING "id";`,
            {
              replacements: {
                categoryId: categoryIds.get(item.category),
                sku: item.sku,
                name: item.name,
                description: item.description,
                pricePaisa: item.price_paisa,
                weightGrams: item.weight_grams
              },
              transaction
            }
          );
          productId = insertedProduct[0].id;
        }

        for (const codeItem of item.codes) {
          await queryInterface.sequelize.query(
            `INSERT INTO "product_codes" ("product_id", "code", "type")
             VALUES (:productId, :code, :type)
             ON CONFLICT ("code") DO NOTHING;`,
            {
              replacements: {
                productId,
                code: codeItem.code,
                type: codeItem.type
              },
              transaction
            }
          );
        }

        await queryInterface.sequelize.query(
          `INSERT INTO "inventory" ("product_id", "quantity", "reorder_level")
           VALUES (:productId, 0, 0)
           ON CONFLICT ("product_id") DO NOTHING;`,
          {
            replacements: { productId },
            transaction
          }
        );
      }
    });
  },

  async down(queryInterface) {
    assertNotProduction(queryInterface);

    await queryInterface.sequelize.transaction(async (transaction) => {
      const seededSkus = SEED_PRODUCTS.map((item) => item.sku);
      const seededCategoriesLower = SEED_CATEGORIES.map((name) => name.toLowerCase());

      const [protectedProducts] = await queryInterface.sequelize.query(
        `SELECT p."sku"
         FROM "products" p
         WHERE p."sku" IN (:seededSkus)
           AND EXISTS (
             SELECT 1 FROM "stock_movements" sm WHERE sm."product_id" = p."id"
           )
         ORDER BY p."sku" ASC;`,
        { replacements: { seededSkus }, transaction }
      );

      if (protectedProducts.length > 0) {
        console.warn(
          `[dev-catalogue:undo] Keeping ${protectedProducts.length} seeded product(s) with stock_movements history: ${protectedProducts.map((row) => row.sku).join(', ')}`
        );
      }

      await queryInterface.sequelize.query(
        `DELETE FROM "products" p
         WHERE p."sku" IN (:seededSkus)
           AND NOT EXISTS (
             SELECT 1 FROM "stock_movements" sm WHERE sm."product_id" = p."id"
           );`,
        {
          replacements: { seededSkus },
          transaction
        }
      );

      await queryInterface.sequelize.query(
        `DELETE FROM "categories" c
         WHERE LOWER(c."name") IN (:seededCategoriesLower)
           AND NOT EXISTS (
             SELECT 1 FROM "products" p WHERE p."category_id" = c."id"
           );`,
        { replacements: { seededCategoriesLower }, transaction }
      );
    });
  }
};
