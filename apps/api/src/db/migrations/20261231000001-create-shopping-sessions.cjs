'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'shopping_sessions',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()')
          },
          user_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: {
              model: 'users',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          status: {
            type: Sequelize.STRING(32),
            allowNull: false,
            defaultValue: 'active'
          },
          started_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          },
          last_activity_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          },
          expires_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false
          },
          ended_at: {
            type: 'TIMESTAMPTZ',
            allowNull: true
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

      await queryInterface.addIndex('shopping_sessions', ['user_id'], {
        name: 'shopping_sessions_user_id_idx',
        transaction
      });

      await queryInterface.addIndex('shopping_sessions', ['status'], {
        name: 'shopping_sessions_status_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        `CREATE UNIQUE INDEX "shopping_sessions_one_open_per_user"
         ON "shopping_sessions" ("user_id")
         WHERE "status" IN ('active', 'checkout');`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "shopping_sessions"
         ADD CONSTRAINT "shopping_sessions_status_check"
         CHECK ("status" IN ('active', 'checkout', 'paid', 'completed', 'cancelled', 'expired'));`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "shopping_sessions"
         ADD CONSTRAINT "shopping_sessions_expires_after_started"
         CHECK ("expires_at" > "started_at");`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "shopping_sessions"
         ADD CONSTRAINT "shopping_sessions_ended_at_status_check"
         CHECK (
           CASE
             WHEN "status" IN ('active', 'checkout') THEN "ended_at" IS NULL
             WHEN "status" IN ('paid', 'completed', 'cancelled', 'expired') THEN "ended_at" IS NOT NULL
             ELSE true
           END
         );`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('shopping_sessions', { transaction });
    });
  }
};
