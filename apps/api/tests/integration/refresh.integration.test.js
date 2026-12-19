import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { sequelize } from '../../src/db/index.js';
import {
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  REFRESH_TOKEN_TTL_MS
} from '../../src/modules/auth/auth.cookies.js';
import { hashRefreshToken } from '../../src/modules/auth/auth.service.js';
import { RefreshToken } from '../../src/modules/auth/refreshToken.model.js';
import { User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');
const clientTypeMigration = require('../../src/db/migrations/20261216000001-add-client-type-to-refresh-tokens.cjs');
const { Sequelize } = require('sequelize');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

function extractRefreshCookie(setCookieHeader) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!match) {
    return null;
  }
  const valuePart = match.split(';')[0].slice(`${REFRESH_COOKIE_NAME}=`.length);
  return {
    rawHeader: match,
    cookiePair: `${REFRESH_COOKIE_NAME}=${valuePart}`,
    value: decodeURIComponent(valuePart)
  };
}

async function registerAndLogin(app, overrides = {}) {
  const email = overrides.email || 'refresh-user@example.com';
  const password = overrides.password || 'StrongRefreshPass123!';
  const name = overrides.name || 'Refresh User';

  const registerRes = await request(app).post('/api/v1/auth/register').send({
    name,
    email,
    password
  });
  expect(registerRes.status).toBe(201);

  const loginRes = await request(app).post('/api/v1/auth/login').send({
    email,
    password
  });
  expect(loginRes.status).toBe(200);

  return {
    user: registerRes.body.data.user,
    loginRes,
    cookie: extractRefreshCookie(loginRes.headers['set-cookie'])
  };
}

async function countUsableTokens(familyId) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*)::int AS usable
     FROM "refresh_tokens"
     WHERE "family_id" = :familyId AND "used_at" IS NULL AND "revoked_at" IS NULL;`,
    { replacements: { familyId } }
  );
  return rows[0].usable;
}

describe('Refresh tokens & logout (integration)', () => {
  beforeAll(async () => {
    await sequelize.authenticate();
    const queryInterface = sequelize.getQueryInterface();
    const desc = await queryInterface.describeTable('refresh_tokens');
    if (!desc.client_type) {
      await clientTypeMigration.up(queryInterface, Sequelize);
    }
  });

  beforeEach(async () => {
    await sequelize.query(
      'TRUNCATE TABLE "stock_movements", "inventory", "product_codes", "products", "categories", "refresh_tokens", "users" RESTART IDENTITY;'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('sets HttpOnly, SameSite=Strict, Path=/api/v1/auth, Max-Age cookie on login and stores only SHA-256 hash', async () => {
    const app = createApp();
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    const { user, loginRes, cookie } = await registerAndLogin(app);

    expect(cookie).not.toBeNull();
    expect(cookie.value.length).toBeGreaterThanOrEqual(43); // 32 random bytes base64url
    expect(cookie.rawHeader).toContain('HttpOnly');
    expect(cookie.rawHeader).toContain('SameSite=Strict');
    expect(cookie.rawHeader).toContain(`Path=${REFRESH_COOKIE_PATH}`);
    expect(cookie.rawHeader).toContain(`Max-Age=${REFRESH_TOKEN_TTL_MS / 1000}`);
    expect(cookie.rawHeader).not.toContain('Secure'); // NODE_ENV=test

    // Secure attribute is enabled when NODE_ENV === 'production'.
    expect(getRefreshCookieOptions(1000, 'production').secure).toBe(true);

    const bodyJson = JSON.stringify(loginRes.body);
    expect(bodyJson).not.toContain(cookie.value);
    expect(bodyJson).not.toContain('refreshToken');
    expect(bodyJson).not.toContain('refresh_token');
    expect(bodyJson).not.toContain('token_hash');

    const stored = await RefreshToken.findOne({ where: { user_id: user.id } });
    expect(stored).not.toBeNull();
    expect(stored.token_hash).toBe(hashRefreshToken(cookie.value));
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.used_at).toBeNull();
    expect(stored.revoked_at).toBeNull();

    const dbTtlMs = stored.expires_at.getTime() - stored.created_at.getTime();
    expect(Math.abs(dbTtlMs - REFRESH_TOKEN_TTL_MS)).toBeLessThan(5000);

    const loggedOutput = stdoutSpy.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(loggedOutput).not.toContain(cookie.value);
    expect(loggedOutput).not.toContain(stored.token_hash);
  });

  it('rotates refresh token, issues new access token, and preserves absolute 7-day family expiry', async () => {
    const app = createApp();
    const { cookie: firstCookie } = await registerAndLogin(app);

    const firstRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(firstCookie.value) }
    });

    const refreshRes1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie.cookiePair);

    expect(refreshRes1.status).toBe(200);
    expect(refreshRes1.body.status).toBe('ok');
    expect(refreshRes1.body.data).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 900
    });
    expect(typeof refreshRes1.body.data.accessToken).toBe('string');

    const secondCookie = extractRefreshCookie(refreshRes1.headers['set-cookie']);
    expect(secondCookie).not.toBeNull();
    expect(secondCookie.value).not.toBe(firstCookie.value);
    expect(secondCookie.rawHeader).toContain('HttpOnly');
    expect(secondCookie.rawHeader).toContain('SameSite=Strict');
    expect(secondCookie.rawHeader).toContain(`Path=${REFRESH_COOKIE_PATH}`);
    expect(JSON.stringify(refreshRes1.body)).not.toContain(secondCookie.value);

    const reloadedFirst = await RefreshToken.findByPk(firstRow.id);
    const secondRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(secondCookie.value) }
    });
    expect(reloadedFirst.used_at).not.toBeNull();
    expect(secondRow.family_id).toBe(firstRow.family_id);
    expect(secondRow.expires_at.getTime()).toBe(firstRow.expires_at.getTime());

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshRes1.body.data.accessToken}`);
    expect(meRes.status).toBe(200);

    const refreshRes2 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookie.cookiePair);
    expect(refreshRes2.status).toBe(200);

    const thirdCookie = extractRefreshCookie(refreshRes2.headers['set-cookie']);
    const thirdRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(thirdCookie.value) }
    });
    expect(thirdRow.family_id).toBe(firstRow.family_id);
    expect(thirdRow.expires_at.getTime()).toBe(firstRow.expires_at.getTime());
  });

  it('revokes entire token family and clears cookie when an already-used token is replayed', async () => {
    const app = createApp();
    const { cookie: t1Cookie } = await registerAndLogin(app);

    const firstRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(t1Cookie.value) }
    });

    const rotateRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair);
    expect(rotateRes.status).toBe(200);
    const t2Cookie = extractRefreshCookie(rotateRes.headers['set-cookie']);

    // Replay T1 -> 401 and revokes entire family (including T2).
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair);

    expect(replayRes.status).toBe(401);
    expect(replayRes.body).toEqual({
      status: 'error',
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired refresh token'
      }
    });
    const cleared = extractRefreshCookie(replayRes.headers['set-cookie']);
    expect(cleared?.value).toBe('');
    expect(cleared?.rawHeader).toContain(`Path=${REFRESH_COOKIE_PATH}`);

    expect(await countUsableTokens(firstRow.family_id)).toBe(0);

    // T2 can no longer be used either.
    const t2Res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t2Cookie.cookiePair);
    expect(t2Res.status).toBe(401);
  });

  it('allows only one of two simultaneous refreshes with the same token and leaves no usable tokens', async () => {
    const app = createApp();
    const { cookie: t1Cookie } = await registerAndLogin(app);
    const firstRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(t1Cookie.value) }
    });

    const [resA, resB] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').set('Cookie', t1Cookie.cookiePair),
      request(app).post('/api/v1/auth/refresh').set('Cookie', t1Cookie.cookiePair)
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    const winnerRes = resA.status === 200 ? resA : resB;
    const loserRes = resA.status === 401 ? resA : resB;

    expect(loserRes.body.error.code).toBe('UNAUTHORIZED');
    expect(extractRefreshCookie(loserRes.headers['set-cookie'])?.value).toBe('');
    expect(await countUsableTokens(firstRow.family_id)).toBe(0);

    // Winner's rotated token was revoked by loser's reuse detection and cannot be used.
    const winnerCookie = extractRefreshCookie(winnerRes.headers['set-cookie']);
    const afterRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', winnerCookie.cookiePair);
    expect(afterRes.status).toBe(401);
  });

  it('deterministically revokes all tokens when old-token reuse overlaps rotation of newest token (rotation locks first)', async () => {
    const app = createApp();
    const { cookie: t1Cookie } = await registerAndLogin(app);

    const t1Row = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(t1Cookie.value) }
    });

    // Rotate T1 -> T2.
    const rotate1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair);
    expect(rotate1.status).toBe(200);
    const t2Cookie = extractRefreshCookie(rotate1.headers['set-cookie']);

    // Pause T2 rotation right before inserting T3 (while T2 holds the family advisory lock),
    // start T1 reuse so T1 blocks waiting on the same family advisory lock, then let T2 commit T3.
    const origCreate = RefreshToken.create.bind(RefreshToken);
    let signalT2InsideLock;
    const t2InsideLockPromise = new Promise((resolve) => {
      signalT2InsideLock = resolve;
    });
    let releaseT2Create;
    const t2CreateGate = new Promise((resolve) => {
      releaseT2Create = resolve;
    });

    vi.spyOn(RefreshToken, 'create').mockImplementationOnce(async (values, options) => {
      signalT2InsideLock();
      await t2CreateGate;
      return origCreate(values, options);
    });

    const t2Promise = request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t2Cookie.cookiePair)
      .then((res) => res);

    await t2InsideLockPromise;

    const t1ReusePromise = request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair)
      .then((res) => res);

    // Give T1 reuse a brief moment to enter its transaction and block on pg_advisory_xact_lock.
    await new Promise((resolve) => setTimeout(resolve, 60));
    releaseT2Create();

    const [t2Res, t1ReuseRes] = await Promise.all([t2Promise, t1ReusePromise]);

    expect(t2Res.status).toBe(200);
    expect(t1ReuseRes.status).toBe(401);
    expect(await countUsableTokens(t1Row.family_id)).toBe(0);

    const t3Cookie = extractRefreshCookie(t2Res.headers['set-cookie']);
    const t3Followup = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t3Cookie.cookiePair);
    expect(t3Followup.status).toBe(401);
  });

  it('deterministically blocks newest-token rotation when old-token reuse acquires the family lock first', async () => {
    const app = createApp();
    const { cookie: t1Cookie } = await registerAndLogin(app);

    const t1Row = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(t1Cookie.value) }
    });

    // Rotate T1 -> T2.
    const rotate1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair);
    expect(rotate1.status).toBe(200);
    const t2Cookie = extractRefreshCookie(rotate1.headers['set-cookie']);

    // Pause T1 reuse right as it updates revoked_at (holding the family advisory lock),
    // launch T2 rotation so T2 blocks on the family lock, then let T1 commit revocation.
    const origUpdate = RefreshToken.update.bind(RefreshToken);
    let signalT1InsideLock;
    const t1InsideLockPromise = new Promise((resolve) => {
      signalT1InsideLock = resolve;
    });
    let releaseT1Revoke;
    const t1RevokeGate = new Promise((resolve) => {
      releaseT1Revoke = resolve;
    });

    vi.spyOn(RefreshToken, 'update').mockImplementationOnce(async (values, options) => {
      signalT1InsideLock();
      await t1RevokeGate;
      return origUpdate(values, options);
    });

    const t1ReusePromise = request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair)
      .then((res) => res);

    await t1InsideLockPromise;

    const t2Promise = request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t2Cookie.cookiePair)
      .then((res) => res);

    await new Promise((resolve) => setTimeout(resolve, 60));
    releaseT1Revoke();

    const [t1ReuseRes, t2Res] = await Promise.all([t1ReusePromise, t2Promise]);

    expect(t1ReuseRes.status).toBe(401);
    expect(t2Res.status).toBe(401);
    expect(extractRefreshCookie(t2Res.headers['set-cookie'])?.value).toBe('');
    expect(await countUsableTokens(t1Row.family_id)).toBe(0);
  });

  it('returns identical generic 401 and clears cookie for missing, invalid, expired, revoked tokens, and inactive users', async () => {
    const app = createApp();
    const { user, cookie } = await registerAndLogin(app);

    const expectedErrorBody = {
      status: 'error',
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired refresh token'
      }
    };

    const missingRes = await request(app).post('/api/v1/auth/refresh');
    expect(missingRes.status).toBe(401);
    expect(missingRes.body).toEqual(expectedErrorBody);
    expect(extractRefreshCookie(missingRes.headers['set-cookie'])?.value).toBe('');

    const unknownRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${crypto.randomBytes(32).toString('base64url')}`);
    expect(unknownRes.status).toBe(401);
    expect(unknownRes.body).toEqual(expectedErrorBody);
    expect(extractRefreshCookie(unknownRes.headers['set-cookie'])?.value).toBe('');

    // Inactive user cannot refresh.
    await User.update({ is_active: false }, { where: { id: user.id } });
    const inactiveRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);
    expect(inactiveRes.status).toBe(401);
    expect(inactiveRes.body).toEqual(expectedErrorBody);
    expect(extractRefreshCookie(inactiveRes.headers['set-cookie'])?.value).toBe('');

    // Re-activate user and expire the token in DB.
    await User.update({ is_active: true }, { where: { id: user.id } });
    await RefreshToken.update(
      { expires_at: new Date(Date.now() - 1000) },
      { where: { token_hash: hashRefreshToken(cookie.value) } }
    );
    const expiredRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual(expectedErrorBody);
    expect(extractRefreshCookie(expiredRes.headers['set-cookie'])?.value).toBe('');

    // Revoked token.
    await RefreshToken.update(
      { expires_at: new Date(Date.now() + 60000), revoked_at: new Date() },
      { where: { token_hash: hashRefreshToken(cookie.value) } }
    );
    const revokedRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual(expectedErrorBody);
    expect(extractRefreshCookie(revokedRes.headers['set-cookie'])?.value).toBe('');
  });

  it('does not clear the cookie on a 500 error and allows the same refresh token on retry', async () => {
    const app = createApp();
    const { cookie } = await registerAndLogin(app);

    vi.spyOn(RefreshToken, 'findOne').mockRejectedValueOnce(new Error('Transient database error'));

    const failedRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);

    expect(failedRes.status).toBe(500);
    expect(failedRes.body).toEqual({
      status: 'error',
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error'
      }
    });
    expect(failedRes.headers['set-cookie']).toBeUndefined();

    const retryRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);

    expect(retryRes.status).toBe(200);
    expect(typeof retryRes.body.data.accessToken).toBe('string');
    const rotatedCookie = extractRefreshCookie(retryRes.headers['set-cookie']);
    expect(rotatedCookie).not.toBeNull();
    expect(rotatedCookie.value).not.toBe(cookie.value);
  });

  it('logout revokes the token family, clears cookie with matching attributes, and is safe to call twice', async () => {
    const app = createApp();
    const { cookie: t1Cookie } = await registerAndLogin(app);

    const t1Row = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(t1Cookie.value) }
    });

    const logoutRes1 = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', t1Cookie.cookiePair);

    expect(logoutRes1.status).toBe(200);
    expect(logoutRes1.body.status).toBe('ok');

    const cleared1 = extractRefreshCookie(logoutRes1.headers['set-cookie']);
    expect(cleared1).not.toBeNull();
    expect(cleared1.value).toBe('');
    expect(cleared1.rawHeader).toContain('HttpOnly');
    expect(cleared1.rawHeader).toContain('SameSite=Strict');
    expect(cleared1.rawHeader).toContain(`Path=${REFRESH_COOKIE_PATH}`);
    expect(await countUsableTokens(t1Row.family_id)).toBe(0);

    // Calling logout a second time (with cookie or without cookie) succeeds cleanly.
    const logoutRes2 = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', t1Cookie.cookiePair);
    expect(logoutRes2.status).toBe(200);
    expect(extractRefreshCookie(logoutRes2.headers['set-cookie'])?.value).toBe('');

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', t1Cookie.cookiePair);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('rejects disallowed Origin on refresh/logout and sets CORS credentials only for configured origins', async () => {
    const app = createApp();
    const { cookie } = await registerAndLogin(app);
    const allowedOrigin = env.CORS_ORIGINS[0];

    const badRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', cookie.cookiePair);
    expect(badRefresh.status).toBe(403);
    expect(badRefresh.body.error.code).toBe('CORS_FORBIDDEN');
    expect(badRefresh.headers['access-control-allow-credentials']).toBeUndefined();

    const badLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', cookie.cookiePair);
    expect(badLogout.status).toBe(403);
    expect(badLogout.body.error.code).toBe('CORS_FORBIDDEN');
    expect(badLogout.headers['access-control-allow-credentials']).toBeUndefined();

    // Token was not rotated or revoked by rejected Origin requests.
    const goodRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', allowedOrigin)
      .set('Cookie', cookie.cookiePair);
    expect(goodRefresh.status).toBe(200);
    expect(goodRefresh.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(goodRefresh.headers['access-control-allow-credentials']).toBe('true');

    const rotatedCookie = extractRefreshCookie(goodRefresh.headers['set-cookie']);
    const goodLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', allowedOrigin)
      .set('Cookie', rotatedCookie.cookiePair);
    expect(goodLogout.status).toBe(200);
    expect(goodLogout.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(goodLogout.headers['access-control-allow-credentials']).toBe('true');
  });

  it('sets Cache-Control: no-store on web login and web refresh responses', async () => {
    const app = createApp();
    const { loginRes, cookie } = await registerAndLogin(app);

    expect(loginRes.headers['cache-control']).toBe('no-store');

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie.cookiePair);

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.headers['cache-control']).toBe('no-store');
  });

  it('keeps pre-migration refresh token rows valid as web tokens and enforces client_type CHECK constraint', async () => {
    assertTestDatabase(sequelize.config.database);
    const queryInterface = sequelize.getQueryInterface();

    const initialDesc = await queryInterface.describeTable('refresh_tokens');
    if (initialDesc.client_type) {
      await clientTypeMigration.down(queryInterface);
    }
    try {
      const user = await User.create({
        name: 'Pre Migration User',
        email: 'pre-mig@example.com',
        password_hash: 'pre-mig-hash',
        role: 'customer',
        is_active: true
      });

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashRefreshToken(rawToken);
      const familyId = crypto.randomUUID();

      await sequelize.query(
        `INSERT INTO "refresh_tokens" ("user_id", "family_id", "token_hash", "expires_at")
         VALUES (:userId, :familyId, :tokenHash, :expiresAt);`,
        {
          replacements: {
            userId: user.id,
            familyId,
            tokenHash,
            expiresAt: new Date(Date.now() + 60_000)
          }
        }
      );

      await clientTypeMigration.up(queryInterface, Sequelize);

      const migratedRow = await RefreshToken.findOne({ where: { token_hash: tokenHash } });
      expect(migratedRow.client_type).toBe('web');

      const app = createApp();
      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${rawToken}`);
      expect(refreshRes.status).toBe(200);

      await expect(
        sequelize.query(
          `INSERT INTO "refresh_tokens" ("user_id", "family_id", "token_hash", "client_type", "expires_at")
           VALUES (:userId, :familyId, :tokenHash, 'desktop', :expiresAt);`,
          {
            replacements: {
              userId: user.id,
              familyId,
              tokenHash: hashRefreshToken('bad-client-type-token'),
              expiresAt: new Date(Date.now() + 60_000)
            }
          }
        )
      ).rejects.toThrow(/refresh_tokens_client_type_check/);
    } finally {
      // Ensure column/constraint are restored even if an assertion throws.
      const tableDesc = await queryInterface.describeTable('refresh_tokens');
      if (!tableDesc.client_type) {
        await clientTypeMigration.up(queryInterface, Sequelize);
      }
    }
  });

  it('supports mobile login without cookie, rotates refresh tokens in JSON body, and logs nothing sensitive', async () => {
    const app = createApp();
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await request(app).post('/api/v1/auth/register').send({
      name: 'Mobile Customer',
      email: 'mobile@example.com',
      password: 'StrongMobilePass123!'
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.headers['set-cookie']).toBeUndefined();
    expect(loginRes.headers['cache-control']).toBe('no-store');
    expect(loginRes.body.status).toBe('ok');
    expect(typeof loginRes.body.data.accessToken).toBe('string');
    expect(typeof loginRes.body.data.refresh_token).toBe('string');
    expect(loginRes.body.data.refresh_token.length).toBeGreaterThanOrEqual(43);
    expect(typeof loginRes.body.data.refresh_expires_at).toBe('string');
    expect(Number.isNaN(Date.parse(loginRes.body.data.refresh_expires_at))).toBe(false);

    const t1 = loginRes.body.data.refresh_token;
    const t1Row = await RefreshToken.findOne({ where: { token_hash: hashRefreshToken(t1) } });
    expect(t1Row).not.toBeNull();
    expect(t1Row.client_type).toBe('mobile');

    const refreshRes = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: t1 });

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.headers['set-cookie']).toBeUndefined();
    expect(refreshRes.headers['cache-control']).toBe('no-store');
    expect(typeof refreshRes.body.data.accessToken).toBe('string');
    expect(typeof refreshRes.body.data.refresh_token).toBe('string');
    expect(refreshRes.body.data.refresh_token).not.toBe(t1);
    expect(refreshRes.body.data.refresh_expires_at).toBe(loginRes.body.data.refresh_expires_at);

    const t2 = refreshRes.body.data.refresh_token;
    const t2Row = await RefreshToken.findOne({ where: { token_hash: hashRefreshToken(t2) } });
    expect(t2Row.family_id).toBe(t1Row.family_id);
    expect(t2Row.client_type).toBe('mobile');
    expect(t2Row.expires_at.getTime()).toBe(t1Row.expires_at.getTime());

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshRes.body.data.accessToken}`);
    expect(meRes.status).toBe(200);

    const allLogs =
      stdoutSpy.mock.calls.map(([c]) => String(c)).join('') +
      stderrSpy.mock.calls.map(([c]) => String(c)).join('');
    expect(allLogs).not.toContain(t1);
    expect(allLogs).not.toContain(t2);
  });

  it('revokes entire mobile token family on reuse, serializes concurrent refreshes, and rejects inactive users', async () => {
    const app = createApp();

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Mobile Reuse User',
      email: 'mobile-reuse@example.com',
      password: 'StrongMobilePass123!'
    });
    const userId = reg.body.data.user.id;

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile-reuse@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const t1 = loginRes.body.data.refresh_token;
    const t1Row = await RefreshToken.findOne({ where: { token_hash: hashRefreshToken(t1) } });

    // Concurrent refreshes with T1: only one succeeds, and the other triggers reuse revocation leaving 0 usable tokens.
    const [resA, resB] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').send({ refresh_token: t1 }),
      request(app).post('/api/v1/auth/refresh').send({ refresh_token: t1 })
    ]);
    expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 401]);
    const winnerToken = (resA.status === 200 ? resA : resB).body.data.refresh_token;
    expect(await countUsableTokens(t1Row.family_id)).toBe(0);

    const winnerFollowup = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: winnerToken });
    expect(winnerFollowup.status).toBe(401);
    expect(winnerFollowup.headers['set-cookie']).toBeUndefined();

    // Sequential reuse + inactive user check with a fresh mobile session.
    const login2 = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile-reuse@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const m1 = login2.body.data.refresh_token;
    const rot = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: m1 });
    const m2 = rot.body.data.refresh_token;

    const replay = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: m1 });
    expect(replay.status).toBe(401);
    expect(replay.headers['set-cookie']).toBeUndefined();

    const afterReplay = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: m2 });
    expect(afterReplay.status).toBe(401);

    // Inactive user cannot refresh in mobile mode.
    const login3 = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile-reuse@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const m3 = login3.body.data.refresh_token;
    await User.update({ is_active: false }, { where: { id: userId } });

    const inactiveRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: m3 });
    expect(inactiveRefresh.status).toBe(401);
    expect(inactiveRefresh.body).toEqual({
      status: 'error',
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired refresh token'
      }
    });
    expect(inactiveRefresh.headers['set-cookie']).toBeUndefined();
  });

  it('rejects cross-mode refresh attempts with 401 without counting as reuse or revoking the legitimate family', async () => {
    const app = createApp();
    const { cookie: webCookie } = await registerAndLogin(app, {
      email: 'cross-mode@example.com'
    });

    const mobileLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'cross-mode@example.com',
      password: 'StrongRefreshPass123!',
      client_type: 'mobile'
    });
    const mobileToken = mobileLogin.body.data.refresh_token;

    // Web token sent in mobile body -> 401, does NOT mark used_at or revoke family.
    const webInMobile = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: webCookie.value });
    expect(webInMobile.status).toBe(401);
    expect(webInMobile.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(webInMobile.body)).not.toContain(webCookie.value);

    const webRowAfterBadAttempt = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(webCookie.value) }
    });
    expect(webRowAfterBadAttempt.used_at).toBeNull();
    expect(webRowAfterBadAttempt.revoked_at).toBeNull();

    // Mobile token sent as web cookie -> 401, does NOT mark used_at or revoke family.
    const mobileInWeb = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${mobileToken}`);
    expect(mobileInWeb.status).toBe(401);
    expect(JSON.stringify(mobileInWeb.body)).not.toContain(mobileToken);

    const mobileRowAfterBadAttempt = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(mobileToken) }
    });
    expect(mobileRowAfterBadAttempt.used_at).toBeNull();
    expect(mobileRowAfterBadAttempt.revoked_at).toBeNull();

    // Legitimate web and mobile refreshes STILL succeed afterwards.
    const validWeb = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', webCookie.cookiePair);
    expect(validWeb.status).toBe(200);

    const validMobile = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: mobileToken });
    expect(validMobile.status).toBe(200);
    expect(typeof validMobile.body.data.refresh_token).toBe('string');
  });

  it('rejects requests sending both cookie and body tokens (or client_type mobile with cookie) with 400 and changes nothing', async () => {
    const app = createApp();
    const { cookie: webCookie } = await registerAndLogin(app, {
      email: 'ambiguous@example.com'
    });

    const mobileLoginWithCookie = await request(app)
      .post('/api/v1/auth/login')
      .set('Cookie', webCookie.cookiePair)
      .send({
        email: 'ambiguous@example.com',
        password: 'StrongRefreshPass123!',
        client_type: 'mobile'
      });
    expect(mobileLoginWithCookie.status).toBe(400);
    expect(mobileLoginWithCookie.body.error.code).toBe('AMBIGUOUS_CLIENT_MODE');
    expect(mobileLoginWithCookie.headers['set-cookie']).toBeUndefined();

    const refreshBoth = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', webCookie.cookiePair)
      .send({ refresh_token: 'some-body-token-value' });
    expect(refreshBoth.status).toBe(400);
    expect(refreshBoth.body.error.code).toBe('AMBIGUOUS_REFRESH_TOKEN');
    expect(refreshBoth.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(refreshBoth.body)).not.toContain('some-body-token-value');
    expect(JSON.stringify(refreshBoth.body)).not.toContain(webCookie.value);

    const logoutBoth = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', webCookie.cookiePair)
      .send({ refresh_token: 'some-body-token-value' });
    expect(logoutBoth.status).toBe(400);
    expect(logoutBoth.body.error.code).toBe('AMBIGUOUS_REFRESH_TOKEN');
    expect(logoutBoth.headers['set-cookie']).toBeUndefined();

    // Original web cookie session was untouched and still refreshes cleanly.
    const validRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', webCookie.cookiePair);
    expect(validRefresh.status).toBe(200);
  });

  it('never echoes submitted refresh_token in validation errors and preserves mobile token on 500 error', async () => {
    const app = createApp();
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const secretOversizedToken = `secret-leak-check-${'x'.repeat(520)}`;
    const validationErr = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: secretOversizedToken });

    expect(validationErr.status).toBe(400);
    expect(validationErr.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(validationErr.body)).not.toContain(secretOversizedToken);
    expect(JSON.stringify(validationErr.body)).not.toContain('secret-leak-check');

    await request(app).post('/api/v1/auth/register').send({
      name: 'Mobile Retry User',
      email: 'mobile-retry@example.com',
      password: 'StrongMobilePass123!'
    });
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile-retry@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const mobileToken = loginRes.body.data.refresh_token;

    vi.spyOn(RefreshToken, 'findOne').mockRejectedValueOnce(new Error('Transient database error'));
    const failedRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: mobileToken });

    expect(failedRes.status).toBe(500);
    expect(failedRes.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(failedRes.body)).not.toContain(mobileToken);

    const retryRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: mobileToken });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.refresh_token).not.toBe(mobileToken);

    const allLogs =
      stdoutSpy.mock.calls.map(([c]) => String(c)).join('') +
      stderrSpy.mock.calls.map(([c]) => String(c)).join('');
    expect(allLogs).not.toContain(secretOversizedToken);
    expect(allLogs).not.toContain(mobileToken);
  });

  it('supports mobile logout without cookies and enforces Origin only when sent', async () => {
    const app = createApp();
    await request(app).post('/api/v1/auth/register').send({
      name: 'Mobile Logout User',
      email: 'mobile-logout@example.com',
      password: 'StrongMobilePass123!'
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'mobile-logout@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const mobileToken = loginRes.body.data.refresh_token;
    const row = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(mobileToken) }
    });

    // Requests carrying disallowed Origin are still rejected even in mobile mode.
    const badOrigin = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com')
      .send({ refresh_token: mobileToken });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe('CORS_FORBIDDEN');

    const logout1 = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refresh_token: mobileToken });
    expect(logout1.status).toBe(200);
    expect(logout1.headers['set-cookie']).toBeUndefined();
    expect(await countUsableTokens(row.family_id)).toBe(0);

    // Idempotent second call.
    const logout2 = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refresh_token: mobileToken });
    expect(logout2.status).toBe(200);
    expect(logout2.headers['set-cookie']).toBeUndefined();

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: mobileToken });
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('does not revoke web family when a web token is sent in the body of POST /auth/logout (mobile mode)', async () => {
    const app = createApp();
    const { cookie: webCookie } = await registerAndLogin(app, {
      email: 'logout-web-in-mobile@example.com'
    });
    const webRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(webCookie.value) }
    });

    const crossLogoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refresh_token: webCookie.value });
    expect(crossLogoutRes.status).toBe(200);
    expect(crossLogoutRes.headers['set-cookie']).toBeUndefined();

    expect(await countUsableTokens(webRow.family_id)).toBe(1);

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', webCookie.cookiePair);
    expect(refreshRes.status).toBe(200);
    expect(typeof refreshRes.body.data.accessToken).toBe('string');
  });

  it('does not revoke mobile family when a mobile token is sent as the refresh cookie on POST /auth/logout (web mode)', async () => {
    const app = createApp();
    await request(app).post('/api/v1/auth/register').send({
      name: 'Logout Mobile In Web User',
      email: 'logout-mobile-in-web@example.com',
      password: 'StrongMobilePass123!'
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'logout-mobile-in-web@example.com',
      password: 'StrongMobilePass123!',
      client_type: 'mobile'
    });
    const mobileToken = loginRes.body.data.refresh_token;
    const mobileRow = await RefreshToken.findOne({
      where: { token_hash: hashRefreshToken(mobileToken) }
    });

    const crossLogoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${mobileToken}`);
    expect(crossLogoutRes.status).toBe(200);

    expect(await countUsableTokens(mobileRow.family_id)).toBe(1);

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: mobileToken });
    expect(refreshRes.status).toBe(200);
    expect(typeof refreshRes.body.data.accessToken).toBe('string');
    expect(typeof refreshRes.body.data.refresh_token).toBe('string');
  });
});
