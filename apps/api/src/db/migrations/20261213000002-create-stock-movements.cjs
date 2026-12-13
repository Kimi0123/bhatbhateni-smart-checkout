'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'stock_movements',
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
            references: {
              model: 'products',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          change: {
            type: Sequelize.INTEGER,
            allowNull: false
          },
          quantity_after: {
            type: Sequelize.INTEGER,
            allowNull: false
          },
          reason: {
            type: Sequelize.ENUM('restock', 'correction', 'damage', 'sale'),
            allowNull: false
          },
          note: {
            type: Sequelize.TEXT,
            allowNull: true
          },
          actor_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: {
              model: 'users',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          request_id: {
            type: Sequelize.STRING(128),
            allowNull: false,
            unique: true
          },
          created_at: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          }
        },
        { transaction }
      );

      await queryInterface.addIndex('stock_movements', ['product_id', 'created_at', 'id'], {
        name: 'stock_movements_product_created_id_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        'ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_change_non_zero" CHECK ("change" <> 0);',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_request_id_non_blank" CHECK ("request_id" ~ \'\\S\' AND "request_id" !~ \'^\\s|\\s$\');',
        { transaction }
      );

      // Row-level append-only trigger: blocks UPDATE and DELETE (does not block TRUNCATE or owner DDL).
      await queryInterface.sequelize.query(
        `CREATE OR REPLACE FUNCTION prevent_stock_movements_mutation()
         RETURNS trigger AS $$
         BEGIN
           RAISE EXCEPTION 'stock_movements is append-only; % is not allowed', TG_OP;
         END;
         $$ LANGUAGE plpgsql;`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `CREATE TRIGGER stock_movements_append_only
         BEFORE UPDATE OR DELETE ON "stock_movements"
         FOR EACH ROW
         EXECUTE FUNCTION prevent_stock_movements_mutation();`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        'DROP TRIGGER IF EXISTS stock_movements_append_only ON "stock_movements";',
        { transaction }
      );
      await queryInterface.sequelize.query(
        'DROP FUNCTION IF EXISTS prevent_stock_movements_mutation();',
        { transaction }
      );
      await queryInterface.dropTable('stock_movements', { transaction });
      await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_stock_movements_reason";', {
        transaction
      });
    });
  }
};
