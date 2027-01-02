import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { sequelize } from '../../src/db/index.js';
import {
  OPEN_SESSION_STATUSES,
  SESSION_IDLE_TIMEOUT_SECONDS,
  ShoppingSession
} from '../../src/modules/sessions/shoppingSession.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { truncateAllTables } from './helpers/truncateAll.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');
const sessionsMigration = require('../../src/db/migrations/20261231000001-create-shopping-sessions.cjs');
const cartItemsMigration = require('../../src/db/migrations/20270102000001-create-cart-items.cjs');
const scanEventsMigration = require('../../src/db/migrations/20270102000002-create-scan-events.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

const PUBLIC_SESSION_KEYS = [
  'id',
  'status',
  'started_at',
  'last_activity_at',
  'expires_at',
  'ended_at'
].sort();

async function createAndLoginUser(
  app,
  { name, email, role = 'customer', password = 'StrongUserPass123!' }
) {
  const regRes = await request(app).post('/api/v1/auth/register').send({
    name,
    email,
    password
  });
  expect(regRes.status).toBe(201);

  if (role !== 'customer') {
    await User.update({ role }, { where: { id: regRes.body.data.user.id } });
  }

  const loginRes = await request(app).post('/api/v1/auth/login').send({
    email,
    password
  });
  expect(loginRes.status).toBe(200);

  return {
    user: { ...regRes.body.data.user, role },
    token: loginRes.body.data.accessToken
  };
}

async function expectConstraintRejection(promise, constraintName) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).not.toBeNull();
  const actualConstraint = caught.original?.constraint || caught.parent?.constraint;
  expect(actualConstraint).toBe(constraintName);
}

describe('Shopping sessions (integration)', () => {
  beforeAll(async () => {
    await sequelize.authenticate();
  });

  beforeEach(async () => {
    await truncateAllTables(sequelize);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('allows customer role only (403 for staff/admin, 401 for missing token or deactivated customer)', async () => {
    const app = createApp();
    const customer = await createAndLoginUser(app, {
      name: 'Customer One',
      email: 'cust-sess-role@example.com',
      role: 'customer'
    });
    const staff = await createAndLoginUser(app, {
      name: 'Staff One',
      email: 'staff-sess-role@example.com',
      role: 'staff'
    });
    const admin = await createAndLoginUser(app, {
      name: 'Admin One',
      email: 'admin-sess-role@example.com',
      role: 'admin'
    });

    const randomUuid = crypto.randomUUID();

    // Missing token -> 401
    expect((await request(app).post('/api/v1/sessions')).status).toBe(401);
    expect((await request(app).get('/api/v1/sessions/current')).status).toBe(401);
    expect((await request(app).post(`/api/v1/sessions/${randomUuid}/cancel`)).status).toBe(401);

    // Staff & Admin -> 403 FORBIDDEN
    for (const actor of [staff, admin]) {
      const startRes = await request(app)
        .post('/api/v1/sessions')
        .set('Authorization', `Bearer ${actor.token}`);
      expect(startRes.status).toBe(403);
      expect(startRes.body.error.code).toBe('FORBIDDEN');

      const currentRes = await request(app)
        .get('/api/v1/sessions/current')
        .set('Authorization', `Bearer ${actor.token}`);
      expect(currentRes.status).toBe(403);

      const cancelRes = await request(app)
        .post(`/api/v1/sessions/${randomUuid}/cancel`)
        .set('Authorization', `Bearer ${actor.token}`);
      expect(cancelRes.status).toBe(403);
    }

    // Customer succeeds -> 201
    const okRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(okRes.status).toBe(201);
    const sessionId = okRes.body.data.session.id;

    // Deactivated customer cannot use any session endpoint -> 401 UNAUTHORIZED
    await User.update({ is_active: false }, { where: { id: customer.user.id } });

    expect(
      (await request(app).post('/api/v1/sessions').set('Authorization', `Bearer ${customer.token}`))
        .status
    ).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/sessions/current')
          .set('Authorization', `Bearer ${customer.token}`)
      ).status
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`/api/v1/sessions/${sessionId}/cancel`)
          .set('Authorization', `Bearer ${customer.token}`)
      ).status
    ).toBe(401);
  });

  it('starts (201) and resumes (200) session with safe shape, rejects extra body fields and bad UUIDs, and GET /current does not extend activity', async () => {
    const app = createApp();
    const customer = await createAndLoginUser(app, {
      name: 'Customer Two',
      email: 'cust-resume@example.com'
    });

    // No current session -> 404
    const noneRes = await request(app)
      .get('/api/v1/sessions/current')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(noneRes.status).toBe(404);

    // Non-empty body rejected on POST /sessions
    const badStartBody = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ user_id: customer.user.id });
    expect(badStartBody.status).toBe(400);
    expect(badStartBody.body.error.code).toBe('VALIDATION_ERROR');

    // Bad UUID on cancel rejected
    const badIdCancel = await request(app)
      .post('/api/v1/sessions/not-a-uuid/cancel')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(badIdCancel.status).toBe(400);
    expect(badIdCancel.body.error.code).toBe('VALIDATION_ERROR');

    // Start with empty JSON body {} -> 201
    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(startRes.status).toBe(201);
    const createdSession = startRes.body.data.session;
    expect(Object.keys(createdSession).sort()).toEqual(PUBLIC_SESSION_KEYS);
    expect(createdSession).not.toHaveProperty('user_id');
    expect(createdSession.status).toBe('active');
    expect(createdSession.ended_at).toBeNull();

    const ttlSeconds =
      (new Date(createdSession.expires_at).getTime() -
        new Date(createdSession.started_at).getTime()) /
      1000;
    expect(ttlSeconds).toBe(SESSION_IDLE_TIMEOUT_SECONDS);

    // Pause briefly so DB clock advances noticeably on subsequent resume.
    await new Promise((resolve) => setTimeout(resolve, 40));

    // GET /current returns open session WITHOUT extending last_activity_at or expires_at
    const currentRes = await request(app)
      .get('/api/v1/sessions/current')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(currentRes.status).toBe(200);
    expect(Object.keys(currentRes.body.data.session).sort()).toEqual(PUBLIC_SESSION_KEYS);
    expect(currentRes.body.data.session.last_activity_at).toBe(createdSession.last_activity_at);
    expect(currentRes.body.data.session.expires_at).toBe(createdSession.expires_at);

    // Resume via POST /sessions (no body) -> 200 and extends timestamps while keeping started_at
    const resumeRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(resumeRes.status).toBe(200);
    const resumed = resumeRes.body.data.session;
    expect(resumed.id).toBe(createdSession.id);
    expect(resumed.started_at).toBe(createdSession.started_at);
    expect(new Date(resumed.last_activity_at).getTime()).toBeGreaterThan(
      new Date(createdSession.last_activity_at).getTime()
    );
    expect(new Date(resumed.expires_at).getTime()).toBeGreaterThan(
      new Date(createdSession.expires_at).getTime()
    );

    // Non-empty body rejected on POST /cancel
    const badCancelBody = await request(app)
      .post(`/api/v1/sessions/${createdSession.id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'extra' });
    expect(badCancelBody.status).toBe(400);
    expect(badCancelBody.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('expires past-due sessions inside the transaction on access and creates a fresh session after expiry', async () => {
    const app = createApp();
    const customer = await createAndLoginUser(app, {
      name: 'Customer Expiry',
      email: 'cust-expiry@example.com'
    });

    const firstStart = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(firstStart.status).toBe(201);
    const firstId = firstStart.body.data.session.id;

    // Force expiry via raw SQL (preserving expires_at > started_at constraint).
    await sequelize.query(
      `UPDATE "shopping_sessions"
       SET "started_at" = CURRENT_TIMESTAMP - interval '3 hours',
           "last_activity_at" = CURRENT_TIMESTAMP - interval '3 hours',
           "expires_at" = CURRENT_TIMESTAMP - interval '1 hour'
       WHERE "id" = :id;`,
      { replacements: { id: firstId } }
    );

    // GET /current must mark it expired in DB before returning 404.
    const currentAfterExpiry = await request(app)
      .get('/api/v1/sessions/current')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(currentAfterExpiry.status).toBe(404);

    const expiredRow1 = await ShoppingSession.findByPk(firstId);
    expect(expiredRow1.status).toBe('expired');
    expect(expiredRow1.ended_at).not.toBeNull();

    // Starting after expiry creates a brand new active session (201).
    const secondStart = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(secondStart.status).toBe(201);
    const secondId = secondStart.body.data.session.id;
    expect(secondId).not.toBe(firstId);

    // Also verify POST /sessions expires an un-swept expired row and creates a new 201 session in one call.
    await sequelize.query(
      `UPDATE "shopping_sessions"
       SET "started_at" = CURRENT_TIMESTAMP - interval '3 hours',
           "last_activity_at" = CURRENT_TIMESTAMP - interval '3 hours',
           "expires_at" = CURRENT_TIMESTAMP - interval '1 minute'
       WHERE "id" = :id;`,
      { replacements: { id: secondId } }
    );

    const thirdStart = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(thirdStart.status).toBe(201);
    expect(thirdStart.body.data.session.id).not.toBe(secondId);

    const expiredRow2 = await ShoppingSession.findByPk(secondId);
    expect(expiredRow2.status).toBe('expired');
    expect(expiredRow2.ended_at).not.toBeNull();
  });

  it('handles idempotent cancel, allows checkout cancel for now, returns 409 for paid/completed, and 404 for another user', async () => {
    const app = createApp();
    const customerA = await createAndLoginUser(app, {
      name: 'Customer A',
      email: 'cust-a-cancel@example.com'
    });
    const customerB = await createAndLoginUser(app, {
      name: 'Customer B',
      email: 'cust-b-cancel@example.com'
    });

    const startRes = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customerA.token}`);
    const sessionAId = startRes.body.data.session.id;

    // Another customer's session returns 404 (and unknown UUID returns 404).
    const otherUserCancel = await request(app)
      .post(`/api/v1/sessions/${sessionAId}/cancel`)
      .set('Authorization', `Bearer ${customerB.token}`);
    expect(otherUserCancel.status).toBe(404);

    const unknownCancel = await request(app)
      .post(`/api/v1/sessions/${crypto.randomUUID()}/cancel`)
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(unknownCancel.status).toBe(404);

    // Repeat cancel succeeds idempotently.
    const cancel1 = await request(app)
      .post(`/api/v1/sessions/${sessionAId}/cancel`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({});
    expect(cancel1.status).toBe(200);
    expect(cancel1.body.data.session.status).toBe('cancelled');
    expect(cancel1.body.data.session.ended_at).not.toBeNull();

    const cancel2 = await request(app)
      .post(`/api/v1/sessions/${sessionAId}/cancel`)
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(cancel2.status).toBe(200);
    expect(cancel2.body.data.session.status).toBe('cancelled');
    expect(cancel2.body.data.session.ended_at).toBe(cancel1.body.data.session.ended_at);

    // Checkout session can be cancelled while payments are not implemented.
    const checkoutStart = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${customerA.token}`);
    const checkoutId = checkoutStart.body.data.session.id;
    await ShoppingSession.update({ status: 'checkout' }, { where: { id: checkoutId } });

    const cancelCheckout = await request(app)
      .post(`/api/v1/sessions/${checkoutId}/cancel`)
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(cancelCheckout.status).toBe(200);
    expect(cancelCheckout.body.data.session.status).toBe('cancelled');

    // Paid and completed sessions return 409 SESSION_NOT_CANCELLABLE.
    for (const terminalStatus of ['paid', 'completed']) {
      const startTerminal = await request(app)
        .post('/api/v1/sessions')
        .set('Authorization', `Bearer ${customerA.token}`);
      const terminalId = startTerminal.body.data.session.id;
      await sequelize.query(
        `UPDATE "shopping_sessions"
         SET "status" = :status, "ended_at" = CURRENT_TIMESTAMP
         WHERE "id" = :id;`,
        { replacements: { id: terminalId, status: terminalStatus } }
      );

      const conflictRes = await request(app)
        .post(`/api/v1/sessions/${terminalId}/cancel`)
        .set('Authorization', `Bearer ${customerA.token}`);
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('SESSION_NOT_CANCELLABLE');
    }
  });

  it('creates exactly one open session on 10 concurrent starts (one 201, nine 200, one row)', async () => {
    const app = createApp();
    const customer = await createAndLoginUser(app, {
      name: 'Concurrent Starter',
      email: 'conc-start@example.com'
    });

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).post('/api/v1/sessions').set('Authorization', `Bearer ${customer.token}`)
      )
    );

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);

    const ids = new Set(responses.map((r) => r.body.data.session.id));
    expect(ids.size).toBe(1);
    expect(await ShoppingSession.count({ where: { user_id: customer.user.id } })).toBe(1);
  });

  it('serializes concurrent cancel and start for one customer across 10 rounds without 500s or two open sessions', async () => {
    const app = createApp();
    const customer = await createAndLoginUser(app, {
      name: 'Concurrent Start Cancel',
      email: 'conc-cancel-start@example.com'
    });

    for (let round = 0; round < 10; round += 1) {
      const seeded = await request(app)
        .post('/api/v1/sessions')
        .set('Authorization', `Bearer ${customer.token}`);
      expect([200, 201]).toContain(seeded.status);
      const sessionId = seeded.body.data.session.id;

      const [cancelRes, startRes] = await Promise.all([
        request(app)
          .post(`/api/v1/sessions/${sessionId}/cancel`)
          .set('Authorization', `Bearer ${customer.token}`),
        request(app).post('/api/v1/sessions').set('Authorization', `Bearer ${customer.token}`)
      ]);

      expect(cancelRes.status).not.toBe(500);
      expect(startRes.status).not.toBe(500);
      expect(cancelRes.status).toBe(200);
      expect([200, 201]).toContain(startRes.status);

      const openCount = await ShoppingSession.count({
        where: {
          user_id: customer.user.id,
          status: OPEN_SESSION_STATUSES
        }
      });
      expect(openCount).toBeLessThanOrEqual(1);
    }
  });

  it('enforces TIMESTAMPTZ columns, database CHECK constraints, partial unique index, and row-safe migration down', async () => {
    const [columnRows] = await sequelize.query(
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_name = 'shopping_sessions'
         AND column_name IN ('started_at', 'last_activity_at', 'expires_at', 'ended_at', 'created_at', 'updated_at');`
    );
    expect(columnRows).toHaveLength(6);
    for (const col of columnRows) {
      expect(col.data_type).toBe('timestamp with time zone');
    }

    const user = await User.create({
      name: 'SQL Constraint User',
      email: 'sql-sess@example.com',
      password_hash: 'hash-value',
      role: 'customer',
      is_active: true
    });

    // Invalid status rejected by CHECK
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "shopping_sessions" ("user_id", "status", "expires_at")
         VALUES (:userId, 'abandoned', CURRENT_TIMESTAMP + interval '1 hour');`,
        { replacements: { userId: user.id } }
      ),
      'shopping_sessions_status_check'
    );

    // expires_at <= started_at rejected by CHECK
    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "shopping_sessions" ("user_id", "status", "started_at", "last_activity_at", "expires_at")
         VALUES (:userId, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);`,
        { replacements: { userId: user.id } }
      ),
      'shopping_sessions_expires_after_started'
    );

    // ended_at NULL for closed statuses rejected by CHECK
    for (const closedStatus of ['cancelled', 'expired', 'paid', 'completed']) {
      await expectConstraintRejection(
        sequelize.query(
          `INSERT INTO "shopping_sessions" ("user_id", "status", "expires_at", "ended_at")
           VALUES (:userId, :status, CURRENT_TIMESTAMP + interval '1 hour', NULL);`,
          { replacements: { userId: user.id, status: closedStatus } }
        ),
        'shopping_sessions_ended_at_status_check'
      );
    }

    // ended_at NOT NULL for open statuses rejected by CHECK
    for (const openStatus of ['active', 'checkout']) {
      await expectConstraintRejection(
        sequelize.query(
          `INSERT INTO "shopping_sessions" ("user_id", "status", "expires_at", "ended_at")
           VALUES (:userId, :status, CURRENT_TIMESTAMP + interval '1 hour', CURRENT_TIMESTAMP);`,
          { replacements: { userId: user.id, status: openStatus } }
        ),
        'shopping_sessions_ended_at_status_check'
      );
    }

    // Insert one open 'active' session -> second open session rejected by partial unique index
    await sequelize.query(
      `INSERT INTO "shopping_sessions" ("user_id", "status", "expires_at")
       VALUES (:userId, 'active', CURRENT_TIMESTAMP + interval '1 hour');`,
      { replacements: { userId: user.id } }
    );

    await expectConstraintRejection(
      sequelize.query(
        `INSERT INTO "shopping_sessions" ("user_id", "status", "expires_at")
         VALUES (:userId, 'checkout', CURRENT_TIMESTAMP + interval '1 hour');`,
        { replacements: { userId: user.id } }
      ),
      'shopping_sessions_one_open_per_user'
    );

    // Migration down succeeds even when rows exist, then restore via up() for subsequent tests.
    const queryInterface = sequelize.getQueryInterface();
    const Sequelize = sequelize.constructor;
    await scanEventsMigration.down(queryInterface);
    await cartItemsMigration.down(queryInterface);
    await sessionsMigration.down(queryInterface);
    const tables = await queryInterface.showAllTables();
    expect(tables).not.toContain('shopping_sessions');

    await sessionsMigration.up(queryInterface, Sequelize);
    await cartItemsMigration.up(queryInterface, Sequelize);
    await scanEventsMigration.up(queryInterface, Sequelize);
    const restoredTables = await queryInterface.showAllTables();
    expect(restoredTables).toContain('shopping_sessions');
  });
});
