import path from 'node:path';
import { createRequire } from 'node:module';
import dotenv from 'dotenv';
import { Client } from 'pg';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../src/db/assertTestDatabase.cjs');

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env'), quiet: true });

const rawDbName = process.env.TEST_DB_NAME || process.env.DB_NAME;
const targetDbName =
  rawDbName && rawDbName.endsWith('_test')
    ? rawDbName
    : `${rawDbName || 'bhatbhateni_checkout'}_test`;

assertTestDatabase(targetDbName);

if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(targetDbName)) {
  throw new Error(`Invalid PostgreSQL database identifier: "${targetDbName}"`);
}

const host = process.env.DB_HOST || '127.0.0.1';
const port = Number(process.env.DB_PORT || 15432);
const user = process.env.DB_USER;
const password = process.env.DB_PASSWORD;

if (!user || !password) {
  throw new Error('DB_USER and DB_PASSWORD must be set in apps/api/.env or environment.');
}

const client = new Client({
  host,
  port,
  user,
  password,
  database: 'postgres'
});

try {
  await client.connect();
  const result = await client.query('SELECT 1 FROM pg_database WHERE datname = $1;', [
    targetDbName
  ]);

  if (result.rowCount > 0) {
    console.log(`[db:test:create] Database "${targetDbName}" already exists.`);
  } else {
    await client.query(`CREATE DATABASE "${targetDbName}";`);
    console.log(`[db:test:create] Created database "${targetDbName}".`);
  }
} finally {
  await client.end();
}
