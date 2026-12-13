'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'inventory',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          product_id: {
            type: Sequelize.UUID,
            allowNull: false,
            unique: true,
            references: {
              model: 'products',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE'
          },
          quantity: {
            type: Sequelize.INTEGER,
            allowNull: false,
            defaultValue: 0
          },
          reorder_level: {
            type: Sequelize.INTEGER,
            allowNull: false,
            defaultValue: 0
          },
          created_at: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          },
          updated_at: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          }
        },
        { transaction }
      );

      // Intentionally omit a quantity >= 0 CHECK constraint so future paid sales can go negative.
      await queryInterface.sequelize.query(
        'ALTER TABLE "inventory" ADD CONSTRAINT "inventory_reorder_level_non_negative" CHECK ("reorder_level" >= 0);',
        { transaction }
      );

      // Backfill an inventory row (quantity 0) for any pre-existing products.
      await queryInterface.sequelize.query(
        `INSERT INTO "inventory" ("product_id", "quantity", "reorder_level")
         SELECT "id", 0, 0 FROM "products"
         ON CONFLICT ("product_id") DO NOTHING;`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('inventory', { transaction });
    });
  }
};
