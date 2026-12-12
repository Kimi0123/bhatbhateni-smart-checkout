import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  AdminCreationCancelledError,
  assertNoCliArgs,
  promptHidden
} from '../scripts/create-admin.js';
import { authorize } from '../src/middleware/authorize.js';
import { AppError } from '../src/utils/AppError.js';

describe('authorize middleware (unit)', () => {
  it('throws at startup when called with no roles or unknown roles', () => {
    expect(() => authorize()).toThrow('authorize() requires at least one role');
    expect(() => authorize('superadmin')).toThrow('Invalid role passed to authorize()');
    expect(() => authorize('customer', 'manager')).toThrow('Invalid role passed to authorize()');
    expect(() => authorize('')).toThrow('Invalid role passed to authorize()');
    expect(() => authorize(123)).toThrow('Invalid role passed to authorize()');
  });

  it('returns 401 UNAUTHORIZED when req.user is missing', () => {
    const middleware = authorize('customer');
    const next = vi.fn();

    middleware({}, {}, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('UNAUTHORIZED');
  });

  it('enforces explicit role lists without hidden hierarchy and does not reveal allowed roles in 403', () => {
    const staffOnly = authorize('staff');
    const next = vi.fn();

    staffOnly({ user: { role: 'admin' } }, {}, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
    expect(err.message).not.toContain('staff');
    expect(err.message).not.toContain('admin');
    expect(err.message).not.toContain('customer');
  });

  it('allows any explicitly listed role and ignores non-req.user role fields', () => {
    const staffOrAdmin = authorize('staff', 'admin');

    const nextStaff = vi.fn();
    staffOrAdmin({ user: { role: 'staff' } }, {}, nextStaff);
    expect(nextStaff).toHaveBeenCalledWith();

    const nextAdmin = vi.fn();
    staffOrAdmin({ user: { role: 'admin' } }, {}, nextAdmin);
    expect(nextAdmin).toHaveBeenCalledWith();

    const nextSpoofed = vi.fn();
    staffOrAdmin(
      {
        user: { role: 'customer' },
        body: { role: 'admin' },
        headers: { 'x-role': 'admin' }
      },
      {},
      nextSpoofed
    );
    const err = nextSpoofed.mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
  });
});

describe('create-admin CLI helpers (unit)', () => {
  it('rejects CLI arguments so passwords cannot be passed on the command line', () => {
    expect(() => assertNoCliArgs(['--password', 'Secret123'])).toThrow();
    expect(() => assertNoCliArgs(['Secret123'])).toThrow();
    expect(() => assertNoCliArgs([])).not.toThrow();
  });

  it('prompts for hidden password without echoing and restores TTY raw mode', async () => {
    const input = new PassThrough();
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = vi.fn((mode) => {
      input.isRaw = mode;
    });

    const chunks = [];
    const output = new PassThrough();
    output.on('data', (chunk) => chunks.push(chunk.toString('utf8')));

    const promise = promptHidden('Password: ', input, output);
    input.write('SecretPass!123\r');

    await expect(promise).resolves.toBe('SecretPass!123');
    expect(input.setRawMode).toHaveBeenNthCalledWith(1, true);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(chunks.join('')).toBe('Password: \n');
  });

  it('restores TTY raw mode and cancels cleanly on Ctrl+C during hidden prompt', async () => {
    const input = new PassThrough();
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = vi.fn((mode) => {
      input.isRaw = mode;
    });

    const chunks = [];
    const output = new PassThrough();
    output.on('data', (chunk) => chunks.push(chunk.toString('utf8')));

    const promise = promptHidden('Password: ', input, output);
    input.write('partial');
    input.write('\x03');

    await expect(promise).rejects.toBeInstanceOf(AdminCreationCancelledError);
    expect(input.setRawMode).toHaveBeenNthCalledWith(1, true);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.isRaw).toBe(false);
    expect(chunks.join('')).toBe('Password: \n');
  });
});
