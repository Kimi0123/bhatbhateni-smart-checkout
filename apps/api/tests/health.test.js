import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { PLACEHOLDER_JWT_SECRET, parseEnv } from '../src/config/env.js';
import { sequelize } from '../src/db/index.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { User } from '../src/modules/users/user.model.js';
import { registerCustomer } from '../src/modules/auth/auth.service.js';

describe('API Health, Middleware, Env & Error Handling', () => {
  const app = createApp();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/v1/health returns 200 when database responds', async () => {
    vi.spyOn(sequelize, 'authenticate').mockResolvedValueOnce(undefined);

    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'bhatbhateni-smart-checkout-api',
      database: 'connected'
    });
    expect(typeof response.body.timestamp).toBe('string');
  });

  it('GET /api/v1/health returns 503 without leaking DB details when database fails', async () => {
    vi.spyOn(sequelize, 'authenticate').mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 127.0.0.1:5432 user=test_user password=test_password')
    );

    const response = await request(app).get('/api/v1/health');
    const serialized = JSON.stringify(response.body);

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'error',
      service: 'bhatbhateni-smart-checkout-api',
      database: 'disconnected',
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database connection unavailable'
      }
    });
    expect(serialized).not.toContain('127.0.0.1');
    expect(serialized).not.toContain('test_user');
    expect(serialized).not.toContain('test_password');
    expect(serialized).not.toContain('stack');
    expect(serialized).not.toContain('ECONNREFUSED');
  });

  it('returns consistent 404 JSON shape for unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      status: 'error',
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found: GET /api/v1/does-not-exist'
      }
    });
  });

  it('logs requests even when express.json rejects malformed JSON', async () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"malformed":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      status: 'error',
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body'
      }
    });

    const loggedOutput = stdoutSpy.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(loggedOutput).toContain('POST /api/v1/auth/login 400');
  });

  it('returns generic code and message for unexpected 4xx errors without leaking err.message', () => {
    const libraryError = Object.assign(new Error('Secret internal parser detail'), {
      status: 415
    });
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis()
    };

    errorHandler(libraryError, {}, res, () => {});

    expect(res.status).toHaveBeenCalledWith(415);
    expect(res.json).toHaveBeenCalledWith({
      status: 'error',
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Unsupported media type'
      }
    });
  });

  it('keeps non-email database errors as 500 instead of 409 during registration', async () => {
    vi.spyOn(User, 'create').mockRejectedValueOnce(new Error('Database connection lost'));

    await expect(
      registerCustomer({
        name: 'Test User',
        email: 'test@example.com',
        password: 'StrongPassword123'
      })
    ).rejects.toThrow('Database connection lost');
  });

  it('validates JWT_SECRET length and rejects placeholder outside NODE_ENV=test', () => {
    const baseEnv = {
      NODE_ENV: 'development',
      PORT: '4000',
      CORS_ORIGIN: 'http://localhost:5173',
      JSON_BODY_LIMIT: '100kb',
      DB_HOST: '127.0.0.1',
      DB_PORT: '5432',
      DB_NAME: 'bhatbhateni_checkout',
      DB_USER: 'bhatbhateni_dev',
      DB_PASSWORD: 'change_me_local_dev_only'
    };

    const shortSecret = parseEnv({ ...baseEnv, JWT_SECRET: 'too_short' });
    expect(shortSecret.success).toBe(false);

    const placeholderInDev = parseEnv({ ...baseEnv, JWT_SECRET: PLACEHOLDER_JWT_SECRET });
    expect(placeholderInDev.success).toBe(false);

    const validInDev = parseEnv({
      ...baseEnv,
      JWT_SECRET: 'a_very_strong_and_unique_development_jwt_secret_123'
    });
    expect(validInDev.success).toBe(true);
  });
});
