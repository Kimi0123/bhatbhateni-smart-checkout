'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'cart_items',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          session_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: {
              model: 'shopping_sessions',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          product_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: {
              model: 'products',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          quantity: {
            type: Sequelize.INTEGER,
            allowNull: false
          },
          created_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          },
          updated_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          }
        },
        { transaction }
      );

      await queryInterface.addIndex('cart_items', ['session_id', 'product_id'], {
        unique: true,
        name: 'cart_items_session_product_unique',
        transaction
      });

      await queryInterface.addIndex('cart_items', ['product_id'], {
        name: 'cart_items_product_id_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        `ALTER TABLE "cart_items"
         ADD CONSTRAINT "cart_items_quantity_check"
         CHECK ("quantity" >= 1 AND "quantity" <= 50);`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('cart_items', { transaction });
    });
  }
};
