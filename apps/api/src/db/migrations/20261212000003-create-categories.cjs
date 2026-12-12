'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'categories',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          name: {
            type: Sequelize.STRING(100),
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

      await queryInterface.sequelize.query(
        'CREATE UNIQUE INDEX "categories_name_lower_unique" ON "categories" (LOWER("name"));',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "categories" ADD CONSTRAINT "categories_name_non_blank" CHECK ("name" ~ \'\\S\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "categories" ADD CONSTRAINT "categories_name_trimmed" CHECK ("name" !~ \'^\\s|\\s$\');',
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('categories', { transaction });
    });
  }
};
