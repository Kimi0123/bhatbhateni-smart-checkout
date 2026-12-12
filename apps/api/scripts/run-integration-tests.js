import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import dotenv from 'dotenv';

const require = createRequire(import.meta.url);
const { assertTestDatabase } = require('../src/db/assertTestDatabase.cjs');

const apiDir = path.resolve(import.meta.dirname, '..');
dotenv.config({ path: path.join(apiDir, '.env'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'integration_test_only_jwt_secret_at_least_32_chars';

if (process.env.INTEGRATION_DB_NAME) {
  process.env.DB_NAME = process.env.INTEGRATION_DB_NAME;
} else if (process.env.DB_NAME && !process.env.DB_NAME.endsWith('_test')) {
  process.env.DB_NAME = `${process.env.DB_NAME}_test`;
}

const cliConfigAll = require('../src/db/config.cjs');
const cliTestConfig = cliConfigAll.test;
const { env } = await import('../src/config/env.js');

if (
  cliTestConfig.database !== env.DB_NAME ||
  cliTestConfig.host !== env.DB_HOST ||
  cliTestConfig.port !== env.DB_PORT ||
  cliTestConfig.username !== env.DB_USER
) {
  throw new Error('Resolved Sequelize runtime config and sequelize-cli test config do not match.');
}

assertTestDatabase(cliTestConfig.database);
assertTestDatabase(env.DB_NAME);

const sequelizeCliBin = require.resolve('sequelize-cli/lib/sequelize', { paths: [apiDir] });
const vitestPkgDir = path.dirname(require.resolve('vitest/package.json', { paths: [apiDir] }));
const vitestBin = path.join(vitestPkgDir, 'vitest.mjs');

console.log(`[test:integration] Running migrations on "${cliTestConfig.database}"...`);
execFileSync(process.execPath, [sequelizeCliBin, 'db:migrate', '--env', 'test'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: process.env
});

console.log(`[test:integration] Running integration tests on "${env.DB_NAME}"...`);
execFileSync(process.execPath, [vitestBin, 'run', '--config', 'vitest.integration.config.js'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: process.env
});
