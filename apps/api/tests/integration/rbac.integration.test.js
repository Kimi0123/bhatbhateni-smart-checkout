import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import argon2 from 'argon2';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCreationCancelledError, runCreateAdminCli } from '../../scripts/create-admin.js';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { sequelize } from '../../src/db/index.js';
import { authenticate } from '../../src/middleware/authenticate.js';
import { authorize } from '../../src/middleware/authorize.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { notFoundHandler } from '../../src/middleware/notFound.js';
import { ARGON2_OPTIONS } from '../../src/modules/auth/auth.service.js';
import { User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');

assertTestDatabase(cliConfig.test?.database);
assertTestDatabase(sequelize.config.database);

const apiDir = path.resolve(import.meta.dirname, '../..');
const createAdminScriptPath = path.join(apiDir, 'scripts', 'create-admin.js');

// Test-only Express app with test-only RBAC routes (never mounted in src/app.js).
function createRbacTestApp() {
  const app = express();
  app.use(express.json());

  app.get('/test/customer-only', authenticate, authorize('customer'), (req, res) => {
    res.status(200).json({ status: 'ok', role: req.user.role });
  });

  app.get('/test/staff-only', authenticate, authorize('staff'), (req, res) => {
    res.status(200).json({ status: 'ok', role: req.user.role });
  });

  app.get('/test/admin-only', authenticate, authorize('admin'), (req, res) => {
    res.status(200).json({ status: 'ok', role: req.user.role });
  });

  app.get('/test/staff-or-admin', authenticate, authorize('staff', 'admin'), (req, res) => {
    res.status(200).json({ status: 'ok', role: req.user.role });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

async function createUserAndLogin(realApp, { name, email, password, role = 'customer' }) {
  const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);
  const user = await User.create({
    name,
    email,
    password_hash: passwordHash,
    role,
    is_active: true
  });

  const loginRes = await request(realApp).post('/api/v1/auth/login').send({ email, password });
  expect(loginRes.status).toBe(200);

  return { user, token: loginRes.body.data.accessToken };
}

function assertForbiddenWithoutRoleLeak(response) {
  expect(response.status).toBe(403);
  expect(response.body).toEqual({
    status: 'error',
    error: {
      code: 'FORBIDDEN',
      message: 'You do not have permission to access this resource'
    }
  });
  const serialized = JSON.stringify(response.body).toLowerCase();
  expect(serialized).not.toContain('customer');
  expect(serialized).not.toContain('staff');
  expect(serialized).not.toContain('admin');
}

function runCreateAdminSubprocess({ args = [], stdinLines = [] }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [createAdminScriptPath, ...args], {
      cwd: apiDir,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DB_HOST: env.DB_HOST,
        DB_PORT: String(env.DB_PORT),
        DB_NAME: env.DB_NAME,
        DB_USER: env.DB_USER,
        DB_PASSWORD: env.DB_PASSWORD,
        JWT_SECRET: env.JWT_SECRET
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });

    if (stdinLines.length > 0) {
      child.stdin.write(`${stdinLines.join('\n')}\n`);
    }
    child.stdin.end();
  });
}

describe('RBAC authorize middleware & create-admin CLI (integration)', () => {
  beforeAll(async () => {
    await sequelize.authenticate();
  });

  beforeEach(async () => {
    await sequelize.query(
      'TRUNCATE TABLE "stock_movements", "inventory", "product_codes", "products", "categories", "refresh_tokens", "users" RESTART IDENTITY;'
    );
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('enforces explicit roles for customer, staff, admin, missing token, and inactive user', async () => {
    const realApp = createApp();
    const rbacApp = createRbacTestApp();

    const customer = await createUserAndLogin(realApp, {
      name: 'Customer User',
      email: 'customer-rbac@example.com',
      password: 'Password123!',
      role: 'customer'
    });
    const staff = await createUserAndLogin(realApp, {
      name: 'Staff User',
      email: 'staff-rbac@example.com',
      password: 'Password123!',
      role: 'staff'
    });
    const admin = await createUserAndLogin(realApp, {
      name: 'Admin User',
      email: 'admin-rbac@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    // Missing token -> 401
    const missingRes = await request(rbacApp).get('/test/customer-only');
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.error.code).toBe('UNAUTHORIZED');

    // Customer checks
    expect(
      (
        await request(rbacApp)
          .get('/test/customer-only')
          .set('Authorization', `Bearer ${customer.token}`)
      ).status
    ).toBe(200);
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/staff-only')
        .set('Authorization', `Bearer ${customer.token}`)
    );
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/admin-only')
        .set('Authorization', `Bearer ${customer.token}`)
    );
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/staff-or-admin')
        .set('Authorization', `Bearer ${customer.token}`)
    );

    // Staff checks
    expect(
      (await request(rbacApp).get('/test/staff-only').set('Authorization', `Bearer ${staff.token}`))
        .status
    ).toBe(200);
    expect(
      (
        await request(rbacApp)
          .get('/test/staff-or-admin')
          .set('Authorization', `Bearer ${staff.token}`)
      ).status
    ).toBe(200);
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/customer-only')
        .set('Authorization', `Bearer ${staff.token}`)
    );
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp).get('/test/admin-only').set('Authorization', `Bearer ${staff.token}`)
    );

    // Admin checks (no hidden hierarchy on customer-only or staff-only)
    expect(
      (await request(rbacApp).get('/test/admin-only').set('Authorization', `Bearer ${admin.token}`))
        .status
    ).toBe(200);
    expect(
      (
        await request(rbacApp)
          .get('/test/staff-or-admin')
          .set('Authorization', `Bearer ${admin.token}`)
      ).status
    ).toBe(200);
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/customer-only')
        .set('Authorization', `Bearer ${admin.token}`)
    );
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp).get('/test/staff-only').set('Authorization', `Bearer ${admin.token}`)
    );

    // Inactive user -> 401
    await User.update({ is_active: false }, { where: { id: staff.user.id } });
    const inactiveRes = await request(rbacApp)
      .get('/test/staff-only')
      .set('Authorization', `Bearer ${staff.token}`);
    expect(inactiveRes.status).toBe(401);
    expect(inactiveRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('reflects DB role promotion and downgrade immediately using the same access token', async () => {
    const realApp = createApp();
    const rbacApp = createRbacTestApp();

    // Promotion: customer -> staff
    const promoted = await createUserAndLogin(realApp, {
      name: 'Promoted User',
      email: 'promoted@example.com',
      password: 'Password123!',
      role: 'customer'
    });

    await User.update({ role: 'staff' }, { where: { id: promoted.user.id } });

    const staffAccess = await request(rbacApp)
      .get('/test/staff-only')
      .set('Authorization', `Bearer ${promoted.token}`);
    expect(staffAccess.status).toBe(200);
    expect(staffAccess.body.role).toBe('staff');

    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/customer-only')
        .set('Authorization', `Bearer ${promoted.token}`)
    );

    // Downgrade: admin -> customer loses admin access immediately with the same token
    const downgraded = await createUserAndLogin(realApp, {
      name: 'Downgraded Admin',
      email: 'downgraded@example.com',
      password: 'Password123!',
      role: 'admin'
    });

    const beforeDowngrade = await request(rbacApp)
      .get('/test/admin-only')
      .set('Authorization', `Bearer ${downgraded.token}`);
    expect(beforeDowngrade.status).toBe(200);

    await User.update({ role: 'customer' }, { where: { id: downgraded.user.id } });

    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/admin-only')
        .set('Authorization', `Bearer ${downgraded.token}`)
    );
    assertForbiddenWithoutRoleLeak(
      await request(rbacApp)
        .get('/test/staff-or-admin')
        .set('Authorization', `Bearer ${downgraded.token}`)
    );

    const customerAccess = await request(rbacApp)
      .get('/test/customer-only')
      .set('Authorization', `Bearer ${downgraded.token}`);
    expect(customerAccess.status).toBe(200);
    expect(customerAccess.body.role).toBe('customer');
  });

  it('does not mount test-only routes or expose any HTTP endpoint to create admins or staff', async () => {
    const realApp = createApp();

    const notMounted = await request(realApp).get('/test/admin-only');
    expect(notMounted.status).toBe(404);

    for (const attemptedRole of ['admin', 'staff']) {
      const regRes = await request(realApp)
        .post('/api/v1/auth/register')
        .send({
          name: 'Attempt Elevation',
          email: `elevate-${attemptedRole}@example.com`,
          password: 'StrongPassword123!',
          role: attemptedRole
        });
      expect(regRes.status).toBe(400);
      expect(regRes.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('create-admin CLI rejects mismatched confirmation and invalid inputs without creating a user', async () => {
    const adminPassword = 'FirstAdminPassword123!';

    const runInProcess = async (stdinLines) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks = [];
      output.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
      input.end(`${stdinLines.join('\n')}\n`);

      let caughtError = null;
      try {
        await runCreateAdminCli([], input, output);
      } catch (error) {
        caughtError = error;
      }
      return { error: caughtError, outputText: chunks.join('') };
    };

    const mismatch = await runInProcess([
      'Store Admin',
      'admin@bhatbhateni.local',
      adminPassword,
      'DifferentPassword123!'
    ]);
    expect(mismatch.error?.message).toContain('Passwords do not match');
    expect(mismatch.outputText).toContain(env.DB_NAME);
    expect(mismatch.outputText).not.toContain(env.DB_PASSWORD);
    expect(mismatch.outputText).not.toContain(adminPassword);
    expect(await User.count()).toBe(0);

    const shortPass = await runInProcess([
      'Store Admin',
      'admin@bhatbhateni.local',
      'short',
      'short'
    ]);
    expect(shortPass.error?.message).toContain('Validation failed');
    expect(await User.count()).toBe(0);
  });

  it('create-admin CLI subprocess rejects password CLI args, creates admin in test DB, and refuses overwrite', async () => {
    const realApp = createApp();
    const rbacApp = createRbacTestApp();
    const adminPassword = 'FirstAdminPassword123!';

    // Reject CLI password arguments.
    const argResult = await runCreateAdminSubprocess({
      args: ['--password', adminPassword]
    });
    expect(argResult.code).not.toBe(0);
    expect(await User.count()).toBe(0);

    // Create first admin cleanly.
    const createResult = await runCreateAdminSubprocess({
      stdinLines: ['  Store Admin  ', '  Admin@Bhatbhateni.local ', adminPassword, adminPassword]
    });
    expect(createResult.code).toBe(0);
    expect(createResult.stdout).toContain(env.DB_NAME);
    expect(createResult.stdout + createResult.stderr).not.toContain(env.DB_PASSWORD);
    expect(createResult.stdout + createResult.stderr).not.toContain(adminPassword);
    expect(createResult.stdout + createResult.stderr).not.toContain('$argon2id$');

    const created = await User.findOne({
      where: { email: 'admin@bhatbhateni.local' },
      attributes: { include: ['password_hash'] }
    });
    expect(created).not.toBeNull();
    expect(created.name).toBe('Store Admin');
    expect(created.role).toBe('admin');
    expect(created.is_active).toBe(true);
    expect(created.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);

    // Created admin can log in and pass authorize('admin').
    const loginRes = await request(realApp).post('/api/v1/auth/login').send({
      email: 'admin@bhatbhateni.local',
      password: adminPassword
    });
    expect(loginRes.status).toBe(200);
    const adminRes = await request(rbacApp)
      .get('/test/admin-only')
      .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`);
    expect(adminRes.status).toBe(200);

    // Re-running with the same email refuses to overwrite the existing user.
    const overwriteResult = await runCreateAdminSubprocess({
      stdinLines: ['Attacker', 'admin@bhatbhateni.local', 'NewPassword123!', 'NewPassword123!']
    });
    expect(overwriteResult.code).not.toBe(0);
    expect(overwriteResult.stderr).toContain('Refusing to overwrite existing user');

    const reloaded = await User.findOne({
      where: { email: 'admin@bhatbhateni.local' },
      attributes: { include: ['password_hash'] }
    });
    expect(reloaded.id).toBe(created.id);
    expect(reloaded.password_hash).toBe(created.password_hash);
  }, 15_000);

  it('Ctrl+C during TTY hidden prompt restores terminal and creates nothing in the database', async () => {
    const input = new PassThrough();
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = vi.fn((mode) => {
      input.isRaw = mode;
    });

    const output = new PassThrough();
    const cliPromise = runCreateAdminCli([], input, output);

    // Respond to visible Name and Email prompts, then send Ctrl+C during hidden Password prompt.
    setTimeout(() => {
      input.write('CtrlC Admin\n');
      setTimeout(() => {
        input.write('ctrlc@bhatbhateni.local\n');
        setTimeout(() => {
          input.write('partial-secret');
          input.write('\x03');
        }, 20);
      }, 20);
    }, 20);

    await expect(cliPromise).rejects.toBeInstanceOf(AdminCreationCancelledError);
    expect(input.isRaw).toBe(false);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(await User.count()).toBe(0);
  });
});
