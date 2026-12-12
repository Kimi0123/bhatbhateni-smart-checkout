'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'product_codes',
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
            onDelete: 'CASCADE'
          },
          code: {
            type: Sequelize.TEXT,
            allowNull: false,
            unique: true
          },
          type: {
            type: Sequelize.ENUM('barcode', 'qr'),
            allowNull: false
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

      await queryInterface.addIndex('product_codes', ['product_id'], {
        name: 'product_codes_product_id_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        'ALTER TABLE "product_codes" ADD CONSTRAINT "product_codes_code_non_blank" CHECK ("code" ~ \'\\S\' AND "code" !~ \'^\\s|\\s$\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "product_codes" ADD CONSTRAINT "product_codes_type_format" CHECK (("type" = \'barcode\' AND "code" ~ \'^[0-9]{8,14}$\') OR ("type" = \'qr\' AND "code" ~ \'^[A-Za-z0-9._~-]+$\'));',
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('product_codes', { transaction });
      await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_product_codes_type";', {
        transaction
      });
    });
  }
};
