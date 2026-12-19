'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn(
        'refresh_tokens',
        'client_type',
        {
          type: Sequelize.STRING(16),
          allowNull: false,
          defaultValue: 'web'
        },
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_client_type_check" CHECK ("client_type" IN (\'web\', \'mobile\'));',
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        'ALTER TABLE "refresh_tokens" DROP CONSTRAINT IF EXISTS "refresh_tokens_client_type_check";',
        { transaction }
      );

      await queryInterface.removeColumn('refresh_tokens', 'client_type', { transaction });
    });
  }
};
