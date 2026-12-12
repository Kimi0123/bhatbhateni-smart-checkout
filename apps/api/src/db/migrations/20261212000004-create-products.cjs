'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'products',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          category_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: {
              model: 'categories',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          sku: {
            type: Sequelize.STRING(64),
            allowNull: false,
            unique: true
          },
          name: {
            type: Sequelize.STRING(160),
            allowNull: false
          },
          description: {
            type: Sequelize.TEXT,
            allowNull: true
          },
          price_paisa: {
            type: Sequelize.INTEGER,
            allowNull: false
          },
          weight_grams: {
            type: Sequelize.INTEGER,
            allowNull: false
          },
          is_active: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: true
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

      await queryInterface.addIndex('products', ['category_id'], {
        name: 'products_category_id_idx',
        transaction
      });

      await queryInterface.addIndex('products', ['is_active', 'name', 'id'], {
        name: 'products_active_name_id_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        'CREATE UNIQUE INDEX "products_sku_upper_unique" ON "products" (UPPER("sku"));',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "products" ADD CONSTRAINT "products_sku_uppercase" CHECK ("sku" = UPPER("sku"));',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "products" ADD CONSTRAINT "products_sku_non_blank" CHECK ("sku" ~ \'\\S\' AND "sku" !~ \'^\\s|\\s$\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "products" ADD CONSTRAINT "products_name_non_blank" CHECK ("name" ~ \'\\S\' AND "name" !~ \'^\\s|\\s$\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "products" ADD CONSTRAINT "products_price_paisa_positive" CHECK ("price_paisa" > 0);',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "products" ADD CONSTRAINT "products_weight_grams_positive" CHECK ("weight_grams" > 0);',
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('products', { transaction });
    });
  }
};
