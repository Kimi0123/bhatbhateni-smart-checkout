'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'users',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          name: {
            type: Sequelize.STRING(120),
            allowNull: false
          },
          email: {
            type: Sequelize.STRING(255),
            allowNull: false,
            unique: true
          },
          password_hash: {
            type: Sequelize.STRING(255),
            allowNull: false
          },
          role: {
            type: Sequelize.ENUM('customer', 'staff', 'admin'),
            allowNull: false,
            defaultValue: 'customer'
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
        'ALTER TABLE "users" ADD CONSTRAINT "users_name_non_blank" CHECK ("name" ~ \'\\S\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = LOWER("email"));',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "users" ADD CONSTRAINT "users_email_no_edge_whitespace" CHECK ("email" !~ \'^\\s|\\s$\');',
        { transaction }
      );

      await queryInterface.sequelize.query(
        'ALTER TABLE "users" ADD CONSTRAINT "users_email_non_blank" CHECK ("email" ~ \'\\S\');',
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('users', { transaction });
      await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_users_role";', {
        transaction
      });
    });
  }
};
