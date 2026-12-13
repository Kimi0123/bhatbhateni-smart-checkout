import { createRequire } from 'node:module';
import { DatabaseError, UniqueConstraintError, ValidationError } from 'sequelize';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sequelize } from '../../src/db/index.js';
import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, User } from '../../src/modules/users/user.model.js';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../../src/db/assertTestDatabase.cjs');
const cliConfig = require('../../src/db/config.cjs');

const resolvedCliDb = cliConfig.test?.database;
const resolvedSequelizeDb = sequelize.config.database;

if (resolvedCliDb !== resolvedSequelizeDb) {
  throw new Error(
    `Database config mismatch: sequelize-cli="${resolvedCliDb}" vs Sequelize="${resolvedSequelizeDb}"`
  );
}

assertTestDatabase(resolvedCliDb);
assertTestDatabase(resolvedSequelizeDb);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function expectRejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject, but it resolved.');
}

async function expectValidationFailure(promise, expectedField) {
  const error = await expectRejection(promise);
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.name).toBe('SequelizeValidationError');
  expect(error.errors.map((item) => item.path)).toContain(expectedField);
  return error;
}

describe('User model & PostgreSQL schema constraints (integration)', () => {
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

  it('creates a user with UUID default, defaults role=customer and is_active=true, and normalizes email', async () => {
    const created = await User.create({
      name: '  Sita Sharma  ',
      email: '  Sita.Sharma@Example.COM  ',
      password_hash: 'placeholder-hash-value'
    });

    expect(created.id).toMatch(UUID_REGEX);
    expect(created.name).toBe('Sita Sharma');
    expect(created.email).toBe('sita.sharma@example.com');
    expect(created.role).toBe('customer');
    expect(created.is_active).toBe(true);
    expect(created.created_at).toBeInstanceOf(Date);
    expect(created.updated_at).toBeInstanceOf(Date);
  });

  it('excludes password_hash from default queries and JSON serialization', async () => {
    const created = await User.create({
      name: 'Admin User',
      email: 'admin@bhatbhateni.local',
      password_hash: 'secret-bcrypt-hash',
      role: 'admin'
    });

    const jsonOutput = created.toJSON();
    const serialized = JSON.stringify(created);
    expect(jsonOutput).not.toHaveProperty('password_hash');
    expect(serialized).not.toContain('password_hash');
    expect(serialized).not.toContain('secret-bcrypt-hash');

    const foundByPk = await User.findByPk(created.id);
    const foundOne = await User.findOne({ where: { email: 'admin@bhatbhateni.local' } });
    const foundAll = await User.findAll();

    expect(foundByPk.get('password_hash')).toBeUndefined();
    expect(foundOne.get('password_hash')).toBeUndefined();
    expect(foundAll).toHaveLength(1);
    expect(foundAll[0].get('password_hash')).toBeUndefined();
    expect(JSON.stringify(foundAll)).not.toContain('password_hash');
  });

  it('validates email format, non-blank name, role enum, and column max lengths on the model', async () => {
    await expectValidationFailure(
      User.create({
        name: 'Valid Name',
        email: 'not-an-email',
        password_hash: 'hash'
      }),
      'email'
    );

    await expectValidationFailure(
      User.create({
        name: ' \t\n ',
        email: 'valid@example.com',
        password_hash: 'hash'
      }),
      'name'
    );

    await expectValidationFailure(
      User.create({
        name: 'a'.repeat(NAME_MAX_LENGTH + 1),
        email: 'longname@example.com',
        password_hash: 'hash'
      }),
      'name'
    );

    await expectValidationFailure(
      User.create({
        name: 'Long Email User',
        email: `${'a'.repeat(EMAIL_MAX_LENGTH)}@example.com`,
        password_hash: 'hash'
      }),
      'email'
    );

    await expectValidationFailure(
      User.create({
        name: 'Invalid Role User',
        email: 'role@example.com',
        password_hash: 'hash',
        role: 'superadmin'
      }),
      'role'
    );
  });

  it('generates UUID id at the database level when omitted in raw SQL insert', async () => {
    const [rows] = await sequelize.query(`
      INSERT INTO "users" ("name", "email", "password_hash")
      VALUES ('Raw SQL User', 'raw@example.com', 'hash')
      RETURNING "id", "role", "is_active";
    `);

    expect(rows).toHaveLength(1);
    expect(rows[0].id).toMatch(UUID_REGEX);
    expect(rows[0].role).toBe('customer');
    expect(rows[0].is_active).toBe(true);
  });

  it('rejects duplicate email at the database level', async () => {
    await User.create({
      name: 'First User',
      email: 'dup@example.com',
      password_hash: 'hash'
    });

    const error = await expectRejection(
      sequelize.query(`
        INSERT INTO "users" ("name", "email", "password_hash")
        VALUES ('Second User', 'dup@example.com', 'hash');
      `)
    );

    expect(error).toBeInstanceOf(UniqueConstraintError);
    expect(error.original?.code).toBe('23505');
    expect(error.original?.constraint).toBe('users_email_key');
  });

  it('rejects uppercase email inserted by raw SQL', async () => {
    const error = await expectRejection(
      sequelize.query(`
        INSERT INTO "users" ("name", "email", "password_hash")
        VALUES ('Upper Case', 'Upper@Example.com', 'hash');
      `)
    );

    expect(error).toBeInstanceOf(DatabaseError);
    expect(error.original?.code).toBe('23514');
    expect(error.original?.constraint).toBe('users_email_lowercase');
  });

  it('rejects emails with leading or trailing whitespace inserted by raw SQL', async () => {
    for (const badEmail of [' lead@example.com', 'trail@example.com ', '\tboth@example.com\n']) {
      const error = await expectRejection(
        sequelize.query(
          `INSERT INTO "users" ("name", "email", "password_hash") VALUES ('Bad Email', $1, 'hash');`,
          { bind: [badEmail] }
        )
      );

      expect(error).toBeInstanceOf(DatabaseError);
      expect(error.original?.code).toBe('23514');
      expect(error.original?.constraint).toBe('users_email_no_edge_whitespace');
    }
  });

  it('rejects blank names including spaces, tabs, and newlines inserted by raw SQL', async () => {
    for (const blankName of ['', '   ', '\t\t', '\n\r', ' \t\n\r ']) {
      const error = await expectRejection(
        sequelize.query(
          `INSERT INTO "users" ("name", "email", "password_hash") VALUES ($1, 'blank@example.com', 'hash');`,
          { bind: [blankName] }
        )
      );

      expect(error).toBeInstanceOf(DatabaseError);
      expect(error.original?.code).toBe('23514');
      expect(error.original?.constraint).toBe('users_name_non_blank');
    }
  });

  it('rejects an invalid role inserted by raw SQL', async () => {
    const error = await expectRejection(
      sequelize.query(`
        INSERT INTO "users" ("name", "email", "password_hash", "role")
        VALUES ('Bad Role', 'badrole@example.com', 'hash', 'manager');
      `)
    );

    expect(error).toBeInstanceOf(DatabaseError);
    expect(error.original?.code).toBe('22P02');
    expect(error.original?.message).toContain('enum_users_role');
  });
});
