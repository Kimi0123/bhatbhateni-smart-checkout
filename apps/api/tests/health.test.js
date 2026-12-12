import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { sequelize } from '../src/db/index.js';

describe('API Health & Error Handling', () => {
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
});
