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
});
