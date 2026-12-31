import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findReservedRangeForPort,
  parseDockerPortMappings,
  parseEnvContent,
  parseExcludedPortRanges,
  runEnvCheck,
  validatePortValue
} from '../../../scripts/env-check.js';

const tempDirs = [];

function createTempEnvPair(rootContent, apiContent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-env-check-'));
  tempDirs.push(dir);

  const rootEnvPath = path.join(dir, '.env.root');
  const apiEnvPath = path.join(dir, '.env.api');

  if (rootContent !== null) {
    fs.writeFileSync(rootEnvPath, rootContent, 'utf8');
  }
  if (apiContent !== null) {
    fs.writeFileSync(apiEnvPath, apiContent, 'utf8');
  }

  return { dir, rootEnvPath, apiEnvPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/env-check.js', () => {
  it('parses valid .env files and never leaks line values in parse error messages', () => {
    const parsed = parseEnvContent(
      '# comment\nPOSTGRES_PORT=15432\nPOSTGRES_DB="bhatbhateni_checkout" # inline\nPOSTGRES_PASSWORD=\'my#secret\'\n'
    );
    expect(parsed).toEqual({
      POSTGRES_PORT: '15432',
      POSTGRES_DB: 'bhatbhateni_checkout',
      POSTGRES_PASSWORD: 'my#secret'
    });

    const badSecret = 'super-secret-value-never-print';
    expect(() => parseEnvContent(`GOOD=1\nBAD_SYNTAX_${badSecret}\n`, 'apps/api/.env')).toThrow(
      /Invalid syntax in apps\/api\/\.env at line 2/
    );
    try {
      parseEnvContent(`UNCLOSED="${badSecret}\n`, 'root .env');
    } catch (error) {
      expect(error.message).toMatch(/Unterminated quoted value in root \.env at line 1/);
      expect(error.message).not.toContain(badSecret);
    }
  });

  it('validates port integers 1..65535 without echoing invalid values', () => {
    expect(validatePortValue(undefined, 'POSTGRES_PORT', 'root .env')).toMatchObject({
      ok: false,
      error: 'POSTGRES_PORT is missing in root .env.'
    });

    const invalidResult = validatePortValue('notaport99', 'DB_PORT', 'apps/api/.env');
    expect(invalidResult.ok).toBe(false);
    expect(invalidResult.error).toBe(
      'DB_PORT in apps/api/.env must be a whole number from 1 to 65535.'
    );
    expect(invalidResult.error).not.toContain('notaport99');

    expect(validatePortValue('70000', 'POSTGRES_PORT', 'root .env').ok).toBe(false);
    expect(validatePortValue('15432', 'DB_PORT', 'apps/api/.env')).toEqual({
      ok: true,
      port: 15432
    });
  });

  it('parses Windows netsh excludedportrange output including * markers', () => {
    const sample = `
Protocol tcp Port Exclusion Ranges

Start Port    End Port
----------    --------
      5366        5465
     50000       50059     *
`;
    const ranges = parseExcludedPortRanges(sample);
    expect(ranges).toEqual([
      { start: 5366, end: 5465, administered: false },
      { start: 50000, end: 50059, administered: true }
    ]);
    expect(findReservedRangeForPort(5432, ranges)).toEqual({
      start: 5366,
      end: 5465,
      administered: false
    });
    expect(findReservedRangeForPort(15432, ranges)).toBeNull();
  });

  it('passes cleanly when temp .env files, Windows port ranges, Docker port, and TCP reachability all succeed without printing secrets', async () => {
    const secretPw = 'TestOnlySecret_DoNotEcho_99!';
    const { rootEnvPath, apiEnvPath } = createTempEnvPair(
      `POSTGRES_PORT=15432\nPOSTGRES_DB=bhatbhateni_checkout\nPOSTGRES_USER=bhatbhateni_dev\nPOSTGRES_PASSWORD=${secretPw}\n`,
      `DB_HOST=127.0.0.1\nDB_PORT=15432\nDB_NAME=bhatbhateni_checkout\nDB_USER=bhatbhateni_dev\nDB_PASSWORD=${secretPw}\nJWT_SECRET=another_secret_never_print\n`
    );

    const result = await runEnvCheck({
      rootEnvPath,
      apiEnvPath,
      platform: 'win32',
      getWindowsExcludedRanges: () => '      5366        5465\n',
      getDockerPorts: () => '5432/tcp -> 127.0.0.1:15432\n',
      checkTcpConnection: async () => ({ reachable: true })
    });

    const output = result.lines.join('\n');
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(output).toContain('[OK] Ports match: 15432');
    expect(output).toContain('[OK] Docker publishes 127.0.0.1:15432 -> 5432/tcp.');
    expect(output).toContain('[OK] Database is reachable at 127.0.0.1:15432.');
    expect(output).not.toContain(secretPw);
    expect(output).not.toContain('another_secret_never_print');
  });

  it('detects mismatched values, reserved Windows ports, unreachable TCP, and container running without published port without leaking secrets', async () => {
    const rootSecret = 'RootSecret_NeverPrint_1';
    const apiSecret = 'ApiSecret_NeverPrint_2';
    const { rootEnvPath, apiEnvPath } = createTempEnvPair(
      `POSTGRES_PORT=5432\nPOSTGRES_DB=db_a\nPOSTGRES_USER=user_a\nPOSTGRES_PASSWORD=${rootSecret}\n`,
      `DB_HOST=127.0.0.1\nDB_PORT=15432\nDB_NAME=db_b\nDB_USER=user_b\nDB_PASSWORD=${apiSecret}\n`
    );

    const result = await runEnvCheck({
      rootEnvPath,
      apiEnvPath,
      platform: 'win32',
      getWindowsExcludedRanges: () => '      5366        5465\n',
      getDockerPorts: () => '',
      checkTcpConnection: async () => ({ reachable: false, code: 'ECONNREFUSED' })
    });

    const output = result.lines.join('\n');
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(output).toContain(
      'Port mismatch: root POSTGRES_PORT (5432) does not match apps/api/.env DB_PORT (15432).'
    );
    expect(output).toContain('Database name mismatch: POSTGRES_DB (db_a) vs DB_NAME (db_b).');
    expect(output).toContain('Database user mismatch: POSTGRES_USER (user_a) vs DB_USER (user_b).');
    expect(output).toContain('Database passwords do not match');
    expect(output).toContain('Port 5432 falls inside a Windows reserved TCP range (5366-5465).');
    expect(output).toContain('Windows can move reserved TCP ranges after a restart');
    expect(output).toContain('above 10000');
    expect(output).toContain('container is running but publishes no port');
    expect(output).toContain('Database is not reachable at 127.0.0.1:15432 (ECONNREFUSED).');
    expect(output).not.toContain(rootSecret);
    expect(output).not.toContain(apiSecret);
  });

  it('skips docker check cleanly when docker CLI is missing or container does not exist, and detects wrong published port', async () => {
    const { rootEnvPath, apiEnvPath } = createTempEnvPair(
      'POSTGRES_PORT=15432\nPOSTGRES_DB=db1\nPOSTGRES_USER=u1\nPOSTGRES_PASSWORD=p1\n',
      'DB_HOST=127.0.0.1\nDB_PORT=15432\nDB_NAME=db1\nDB_USER=u1\nDB_PASSWORD=p1\n'
    );

    const missingDocker = await runEnvCheck({
      rootEnvPath,
      apiEnvPath,
      platform: 'linux',
      getDockerPorts: () => {
        const err = new Error('spawn docker ENOENT');
        err.code = 'ENOENT';
        throw err;
      },
      checkTcpConnection: async () => ({ reachable: true })
    });
    expect(missingDocker.ok).toBe(true);
    expect(missingDocker.lines.join('\n')).toContain(
      'Docker port check skipped (docker CLI not found)'
    );

    const wrongPortDocker = await runEnvCheck({
      rootEnvPath,
      apiEnvPath,
      platform: 'linux',
      getDockerPorts: () => '5432/tcp -> 127.0.0.1:5433\n',
      checkTcpConnection: async () => ({ reachable: false, code: 'ECONNREFUSED' })
    });
    expect(wrongPortDocker.ok).toBe(false);
    expect(wrongPortDocker.lines.join('\n')).toContain(
      'Docker publishes 127.0.0.1:5433 instead of 127.0.0.1:15432.'
    );

    expect(parseDockerPortMappings('5432/tcp -> 127.0.0.1:15432\n')).toEqual([
      { containerPort: 5432, protocol: 'tcp', hostIp: '127.0.0.1', hostPort: 15432 }
    ]);
  });
});
