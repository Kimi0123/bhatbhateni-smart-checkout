'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'scan_events',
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
          client_event_id: {
            type: Sequelize.STRING(64),
            allowNull: false
          },
          code: {
            type: Sequelize.TEXT,
            allowNull: false
          },
          source: {
            type: Sequelize.STRING(16),
            allowNull: false
          },
          outcome: {
            type: Sequelize.STRING(32),
            allowNull: false
          },
          product_id: {
            type: Sequelize.UUID,
            allowNull: true,
            references: {
              model: 'products',
              key: 'id'
            },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT'
          },
          confirm_duplicate: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: false
          },
          created_at: {
            type: 'TIMESTAMPTZ',
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
          }
        },
        { transaction }
      );

      await queryInterface.addIndex('scan_events', ['session_id', 'client_event_id'], {
        unique: true,
        name: 'scan_events_session_client_event_unique',
        transaction
      });

      await queryInterface.addIndex('scan_events', ['session_id', 'product_id', 'created_at'], {
        name: 'scan_events_session_product_created_at_idx',
        transaction
      });

      await queryInterface.sequelize.query(
        `ALTER TABLE "scan_events"
         ADD CONSTRAINT "scan_events_client_event_id_check"
         CHECK ("client_event_id" ~ '^[A-Za-z0-9_-]+$' AND char_length("client_event_id") <= 64);`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "scan_events"
         ADD CONSTRAINT "scan_events_code_check"
         CHECK (
           "code" ~ '\\S'
           AND char_length("code") BETWEEN 1 AND 128
           AND "code" !~ '[[:cntrl:]]'
           AND "code" !~ '^\\s|\\s$'
         );`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "scan_events"
         ADD CONSTRAINT "scan_events_source_check"
         CHECK ("source" IN ('camera', 'manual'));`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE "scan_events"
         ADD CONSTRAINT "scan_events_outcome_check"
         CHECK (
           "outcome" IN (
             'added',
             'confirm_duplicate',
             'unknown_code',
             'product_unavailable',
             'quantity_limit'
           )
         );`,
        { transaction }
      );

      // Row-level append-only trigger: blocks UPDATE and DELETE (does not block TRUNCATE or owner DDL).
      await queryInterface.sequelize.query(
        `CREATE OR REPLACE FUNCTION prevent_scan_events_mutation()
         RETURNS trigger AS $$
         BEGIN
           RAISE EXCEPTION 'scan_events is append-only; % is not allowed', TG_OP;
         END;
         $$ LANGUAGE plpgsql;`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `CREATE TRIGGER scan_events_append_only
         BEFORE UPDATE OR DELETE ON "scan_events"
         FOR EACH ROW
         EXECUTE FUNCTION prevent_scan_events_mutation();`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        'DROP TRIGGER IF EXISTS scan_events_append_only ON "scan_events";',
        { transaction }
      );
      await queryInterface.sequelize.query(
        'DROP FUNCTION IF EXISTS prevent_scan_events_mutation();',
        { transaction }
      );
      await queryInterface.dropTable('scan_events', { transaction });
    });
  }
};
