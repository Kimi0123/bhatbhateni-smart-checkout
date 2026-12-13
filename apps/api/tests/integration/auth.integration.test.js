import { createRequire } from 'node:module';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { sequelize } from '../../src/db/index.js';
import { AUTH_RATE_LIMITS } from '../../src/modules/auth/auth.rateLimiters.js';
import { User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

function assertSafeResponse(response, forbiddenValues = []) {
  const serialized = JSON.stringify(response.body);
  expect(serialized).not.toContain('password_hash');
  expect(serialized).not.toContain('$argon2id$');
  expect(response.body).not.toHaveProperty('password');
  expect(response.body).not.toHaveProperty('password_hash');

  if (response.body?.data?.user) {
    expect(response.body.data.user).not.toHaveProperty('password');
    expect(response.body.data.user).not.toHaveProperty('password_hash');
  }

  for (const secret of forbiddenValues) {
    expect(serialized).not.toContain(secret);
  }
}

describe('Auth endpoints (integration)', () => {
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

  describe('POST /api/v1/auth/register', () => {
    it('registers a customer with Argon2id password hash and safe JSON user output', async () => {
      const app = createApp();
      const plainPassword = 'StrongPassword123!';

      const res = await request(app).post('/api/v1/auth/register').send({
        name: '  Aarav Adhikari  ',
        email: '  Aarav.Adhikari@Example.COM ',
        password: plainPassword
      });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('ok');
      expect(res.body.data.user).toMatchObject({
        name: 'Aarav Adhikari',
        email: 'aarav.adhikari@example.com',
        role: 'customer',
        is_active: true
      });
      assertSafeResponse(res, [plainPassword]);

      const stored = await User.findByPk(res.body.data.user.id, {
        attributes: { include: ['password_hash'] }
      });
      expect(stored.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      await expect(argon2.verify(stored.password_hash, plainPassword)).resolves.toBe(true);
    });

    it('rejects role, is_active, extra fields, and invalid password lengths without echoing password', async () => {
      const app = createApp();
      const shortPassword = 'short';
      const longPassword = 'x'.repeat(129);

      const roleRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Role Escalation',
        email: 'role@example.com',
        password: 'ValidPassword123',
        role: 'admin'
      });
      expect(roleRes.status).toBe(400);
      expect(roleRes.body.error.code).toBe('VALIDATION_ERROR');
      assertSafeResponse(roleRes, ['ValidPassword123']);

      const activeRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Inactive Attempt',
        email: 'active@example.com',
        password: 'ValidPassword123',
        is_active: false
      });
      expect(activeRes.status).toBe(400);
      expect(activeRes.body.error.code).toBe('VALIDATION_ERROR');
      assertSafeResponse(activeRes, ['ValidPassword123']);

      const shortRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Short Pass',
        email: 'short@example.com',
        password: shortPassword
      });
      expect(shortRes.status).toBe(400);
      expect(shortRes.body.error.code).toBe('VALIDATION_ERROR');
      assertSafeResponse(shortRes, [shortPassword]);

      const longRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Long Pass',
        email: 'long@example.com',
        password: longPassword
      });
      expect(longRes.status).toBe(400);
      expect(longRes.body.error.code).toBe('VALIDATION_ERROR');
      assertSafeResponse(longRes, [longPassword]);
    });

    it('returns 409 for duplicate email sequentially and concurrently', async () => {
      const app = createApp();
      const payload = {
        name: 'Concurrent User',
        email: 'concurrent@example.com',
        password: 'ValidPassword123'
      };

      const [first, second] = await Promise.all([
        request(app).post('/api/v1/auth/register').send(payload),
        request(app).post('/api/v1/auth/register').send(payload)
      ]);

      const statuses = [first.status, second.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const conflictResponse = first.status === 409 ? first : second;
      expect(conflictResponse.body).toEqual({
        status: 'error',
        error: {
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists'
        }
      });
      assertSafeResponse(first, [payload.password]);
      assertSafeResponse(second, [payload.password]);

      const third = await request(app).post('/api/v1/auth/register').send({
        name: 'Duplicate Uppercase',
        email: 'CONCURRENT@example.com',
        password: 'AnotherPassword123'
      });
      expect(third.status).toBe(409);
      expect(third.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
      assertSafeResponse(third, ['AnotherPassword123']);
    });
  });

  describe('POST /api/v1/auth/login', () => {
    it('returns HS256 JWT (15m expiry, id and role only) and safe user object', async () => {
      const app = createApp();
      const password = 'LoginPassword123!';

      const registerRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Login Customer',
        email: 'login@example.com',
        password
      });
      expect(registerRes.status).toBe(201);

      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: '  LOGIN@example.com ',
        password
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.status).toBe('ok');
      expect(loginRes.body.data.tokenType).toBe('Bearer');
      expect(loginRes.body.data.expiresIn).toBe(900);
      expect(loginRes.body.data.user).toMatchObject({
        id: registerRes.body.data.user.id,
        email: 'login@example.com',
        role: 'customer',
        is_active: true
      });
      assertSafeResponse(loginRes, [password]);

      const decodedComplete = jwt.decode(loginRes.body.data.accessToken, { complete: true });
      expect(decodedComplete.header.alg).toBe('HS256');
      expect(Object.keys(decodedComplete.payload).sort()).toEqual(['exp', 'iat', 'id', 'role']);
      expect(decodedComplete.payload.id).toBe(registerRes.body.data.user.id);
      expect(decodedComplete.payload.role).toBe('customer');
      expect(decodedComplete.payload.exp - decodedComplete.payload.iat).toBe(900);
    });

    it('returns identical 401 response for unknown email, wrong password, and inactive account', async () => {
      const app = createApp();
      const password = 'ValidPassword123';

      await request(app).post('/api/v1/auth/register').send({
        name: 'Active Then Disabled',
        email: 'disabled@example.com',
        password
      });

      const unknownRes = await request(app).post('/api/v1/auth/login').send({
        email: 'nobody@example.com',
        password
      });

      const wrongPassRes = await request(app).post('/api/v1/auth/login').send({
        email: 'disabled@example.com',
        password: 'WrongPassword123'
      });

      await User.update({ is_active: false }, { where: { email: 'disabled@example.com' } });

      const inactiveRes = await request(app).post('/api/v1/auth/login').send({
        email: 'disabled@example.com',
        password
      });

      for (const res of [unknownRes, wrongPassRes, inactiveRes]) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual({
          status: 'error',
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password'
          }
        });
        assertSafeResponse(res, [password, 'WrongPassword123']);
      }
    });

    it('still executes argon2.verify with OWASP Argon2id parameters when email is unknown', async () => {
      const app = createApp();
      const verifySpy = vi.spyOn(argon2, 'verify');
      const submittedPassword = 'UnknownEmailPassword123';

      const res = await request(app).post('/api/v1/auth/login').send({
        email: 'does-not-exist@example.com',
        password: submittedPassword
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(verifySpy).toHaveBeenCalledTimes(1);
      expect(verifySpy.mock.calls[0][0]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(verifySpy.mock.calls[0][1]).toBe(submittedPassword);
      assertSafeResponse(res, [submittedPassword]);
    });
  });

  describe('GET /api/v1/auth/me & authenticate middleware', () => {
    it('returns current user from DB and reflects updated DB role rather than token role', async () => {
      const app = createApp();
      const password = 'MePassword123!';

      await request(app).post('/api/v1/auth/register').send({
        name: 'Me User',
        email: 'me@example.com',
        password
      });

      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: 'me@example.com',
        password
      });
      const token = loginRes.body.data.accessToken;

      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.data.user).toMatchObject({
        email: 'me@example.com',
        role: 'customer',
        is_active: true
      });
      assertSafeResponse(meRes, [password]);

      await User.update({ role: 'staff' }, { where: { email: 'me@example.com' } });

      const updatedRoleRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(updatedRoleRes.status).toBe(200);
      expect(updatedRoleRes.body.data.user.role).toBe('staff');
      assertSafeResponse(updatedRoleRes, [password]);
    });

    it('rejects missing, invalid, wrong-secret, non-HS256, expired tokens, and deactivated users', async () => {
      const app = createApp();
      const password = 'TokenCheckPassword123!';

      const regRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Token User',
        email: 'token@example.com',
        password
      });
      const userId = regRes.body.data.user.id;

      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: 'token@example.com',
        password
      });
      const validToken = loginRes.body.data.accessToken;

      const missingRes = await request(app).get('/api/v1/auth/me');
      expect(missingRes.status).toBe(401);
      expect(missingRes.body.error.code).toBe('UNAUTHORIZED');

      const malformedRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not.a.jwt');
      expect(malformedRes.status).toBe(401);
      expect(malformedRes.body.error.code).toBe('UNAUTHORIZED');

      const wrongSecretToken = jwt.sign(
        { id: userId, role: 'customer' },
        'different_secret_at_least_32_characters_long',
        { algorithm: 'HS256', expiresIn: '15m' }
      );
      const wrongSecretRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${wrongSecretToken}`);
      expect(wrongSecretRes.status).toBe(401);
      expect(wrongSecretRes.body.error.code).toBe('UNAUTHORIZED');

      const wrongAlgToken = jwt.sign({ id: userId, role: 'customer' }, env.JWT_SECRET, {
        algorithm: 'HS512',
        expiresIn: '15m'
      });
      const wrongAlgRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${wrongAlgToken}`);
      expect(wrongAlgRes.status).toBe(401);
      expect(wrongAlgRes.body.error.code).toBe('UNAUTHORIZED');

      const expiredToken = jwt.sign({ id: userId, role: 'customer' }, env.JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: '-1s'
      });
      const expiredRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.error.code).toBe('UNAUTHORIZED');

      await User.update({ is_active: false }, { where: { id: userId } });
      const deactivatedRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${validToken}`);
      expect(deactivatedRes.status).toBe(401);
      expect(deactivatedRes.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('Auth rate limiting (429 JSON error shape & separate limiters)', () => {
    it('allows more than 10 successful logins while rate-limiting repeated failures and registrations', async () => {
      const app = createApp();
      const password = 'RateLimitLogin123!';

      const regRes = await request(app).post('/api/v1/auth/register').send({
        name: 'Rate Limit User',
        email: 'ratelimit@example.com',
        password
      });
      expect(regRes.status).toBe(201);

      // Login uses skipSuccessfulRequests: true, so > 10 successful logins succeed.
      for (let i = 0; i < AUTH_RATE_LIMITS.login.limit + 2; i += 1) {
        const okRes = await request(app).post('/api/v1/auth/login').send({
          email: 'ratelimit@example.com',
          password
        });
        expect(okRes.status).toBe(200);
      }

      // Repeated failed logins count against the login limiter and return 429 on the 11th failure.
      for (let i = 0; i < AUTH_RATE_LIMITS.login.limit; i += 1) {
        const res = await request(app).post('/api/v1/auth/login').send({
          email: 'ratelimit@example.com',
          password: 'WrongPassword123'
        });
        expect(res.status).toBe(401);
      }

      const loginBlocked = await request(app).post('/api/v1/auth/login').send({
        email: 'ratelimit@example.com',
        password: 'WrongPassword123'
      });
      expect(loginBlocked.status).toBe(429);
      expect(loginBlocked.body).toEqual({
        status: 'error',
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please try again later.'
        }
      });

      // Register has its own independent limiter (1 request already used above, 9 remaining).
      for (let i = 0; i < AUTH_RATE_LIMITS.register.limit - 1; i += 1) {
        const res = await request(app).post('/api/v1/auth/register').send({
          name: 'Rate Limit User',
          email: 'invalid-email',
          password: 'short'
        });
        expect(res.status).toBe(400);
      }

      const registerBlocked = await request(app).post('/api/v1/auth/register').send({
        name: 'Rate Limit User',
        email: 'ratelimit-reg@example.com',
        password: 'ValidPassword123'
      });
      expect(registerBlocked.status).toBe(429);
      expect(registerBlocked.body).toEqual({
        status: 'error',
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please try again later.'
        }
      });
    });
  });
});
