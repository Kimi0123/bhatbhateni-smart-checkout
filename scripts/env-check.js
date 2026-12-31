import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PORT_DIGITS_REGEX = /^\d+$/;
const EXCLUDED_RANGE_REGEX = /^\s*(\d+)\s+(\d+)(?:\s+\*)?\s*$/;
const DOCKER_PORT_LINE_REGEX = /^\s*(\d+)\/(tcp|udp)\s*->\s*(.+?)\s*$/i;
const CONTAINER_NAME = 'bhatbhateni-postgres';

export function parseEnvContent(content, label = '.env') {
  const values = {};
  const lines = content.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const rawLine = lines[idx].trim();

    if (!rawLine || rawLine.startsWith('#')) {
      continue;
    }

    const line = rawLine.startsWith('export ') ? rawLine.slice(7).trimStart() : rawLine;
    const equalsIndex = line.indexOf('=');

    if (equalsIndex === -1) {
      throw new Error(`Invalid syntax in ${label} at line ${lineNumber}: expected KEY=VALUE.`);
    }

    const key = line.slice(0, equalsIndex).trim();
    if (!ENV_KEY_REGEX.test(key)) {
      throw new Error(`Invalid variable name in ${label} at line ${lineNumber}.`);
    }

    const rest = line.slice(equalsIndex + 1).trimStart();
    if (rest.startsWith('"') || rest.startsWith("'")) {
      const quote = rest[0];
      let parsed = '';
      let closed = false;
      let escaped = false;

      for (let i = 1; i < rest.length; i += 1) {
        const ch = rest[i];
        if (escaped) {
          if (ch === 'n') {
            parsed += '\n';
          } else if (ch === 'r') {
            parsed += '\r';
          } else {
            parsed += ch;
          }
          escaped = false;
          continue;
        }
        if (quote === '"' && ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === quote) {
          const trailing = rest.slice(i + 1).trim();
          if (trailing && !trailing.startsWith('#')) {
            throw new Error(`Invalid trailing characters in ${label} at line ${lineNumber}.`);
          }
          closed = true;
          break;
        }
        parsed += ch;
      }

      if (!closed) {
        throw new Error(`Unterminated quoted value in ${label} at line ${lineNumber}.`);
      }
      values[key] = parsed;
      continue;
    }

    const inlineCommentMatch = /\s+#/.exec(rest);
    const unquoted = inlineCommentMatch ? rest.slice(0, inlineCommentMatch.index) : rest;
    values[key] = unquoted.trim();
  }

  return values;
}

export function validatePortValue(rawValue, keyName, fileLabel) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return {
      ok: false,
      error: `${keyName} is missing in ${fileLabel}.`,
      fix: `Set ${keyName}=15432 (or another unused port from 10001 to 65535) in ${fileLabel}.`
    };
  }

  const trimmed = rawValue.trim();
  if (!PORT_DIGITS_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: `${keyName} in ${fileLabel} must be a whole number from 1 to 65535.`,
      fix: `Set ${keyName} in ${fileLabel} to a valid integer port between 1 and 65535.`
    };
  }

  const port = Number(trimmed);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      error: `${keyName} in ${fileLabel} must be a whole number from 1 to 65535.`,
      fix: `Set ${keyName} in ${fileLabel} to a valid integer port between 1 and 65535.`
    };
  }

  return { ok: true, port };
}

export function parseExcludedPortRanges(netshOutput) {
  const ranges = [];
  for (const line of String(netshOutput || '').split(/\r?\n/)) {
    const match = EXCLUDED_RANGE_REGEX.exec(line);
    if (!match) {
      continue;
    }
    const start = Number(match[1]);
    const end = Number(match[2]);
    ranges.push({
      start,
      end,
      administered: line.trimEnd().endsWith('*')
    });
  }
  return ranges;
}

export function findReservedRangeForPort(port, ranges) {
  return ranges.find((range) => port >= range.start && port <= range.end) || null;
}

export function parseDockerPortMappings(dockerOutput) {
  const mappings = [];
  for (const line of String(dockerOutput || '').split(/\r?\n/)) {
    const match = DOCKER_PORT_LINE_REGEX.exec(line);
    if (!match) {
      continue;
    }
    const containerPort = Number(match[1]);
    const protocol = match[2].toLowerCase();
    const target = match[3].trim();
    const lastColon = target.lastIndexOf(':');
    if (lastColon === -1) {
      continue;
    }
    const hostIp = target.slice(0, lastColon);
    const hostPort = Number(target.slice(lastColon + 1));
    if (!Number.isInteger(hostPort)) {
      continue;
    }
    mappings.push({ containerPort, protocol, hostIp, hostPort });
  }
  return mappings;
}

function defaultGetWindowsExcludedRanges() {
  return execFileSync('netsh', ['interface', 'ipv4', 'show', 'excludedportrange', 'protocol=tcp'], {
    encoding: 'utf8'
  });
}

function defaultGetDockerPorts() {
  return execFileSync('docker', ['port', CONTAINER_NAME], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function defaultCheckTcpConnection(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    function finish(result) {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(result);
    }

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish({ reachable: true }));
    socket.on('timeout', () => finish({ reachable: false, code: 'ETIMEDOUT' }));
    socket.on('error', (error) => finish({ reachable: false, code: error.code || 'ERROR' }));
  });
}

function parseCliArgs(argv) {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  let rootEnvPath = path.join(repoRoot, '.env');
  let apiEnvPath = path.join(repoRoot, 'apps', 'api', '.env');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root-env' && argv[i + 1]) {
      rootEnvPath = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--api-env' && argv[i + 1]) {
      apiEnvPath = path.resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`);
    }
  }

  return { rootEnvPath, apiEnvPath };
}

function readEnvFileSafely(filePath, label, problems, fixes) {
  if (!fs.existsSync(filePath)) {
    problems.push(`Missing ${label} (${path.basename(filePath)}).`);
    fixes.push(`Copy ${label}.example to ${label} and set your local values.`);
    return null;
  }

  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return parseEnvContent(content, label);
  } catch (error) {
    problems.push(error.message);
    fixes.push(`Fix the invalid syntax in ${label} so every non-comment line uses KEY=VALUE.`);
    return null;
  }
}

export async function runEnvCheck(options = {}) {
  const {
    rootEnvPath,
    apiEnvPath,
    platform = process.platform,
    getWindowsExcludedRanges = defaultGetWindowsExcludedRanges,
    getDockerPorts = defaultGetDockerPorts,
    checkTcpConnection = defaultCheckTcpConnection
  } = options;

  const lines = [];
  const problems = [];
  const fixes = [];

  lines.push('=== Bhatbhateni Local Environment Check ===');

  const rootEnv = readEnvFileSafely(rootEnvPath, 'root .env', problems, fixes);
  const apiEnv = readEnvFileSafely(apiEnvPath, 'apps/api/.env', problems, fixes);

  let rootPort = null;
  let apiPort = null;
  let dbHost = '127.0.0.1';

  if (rootEnv && apiEnv) {
    const rootPortResult = validatePortValue(rootEnv.POSTGRES_PORT, 'POSTGRES_PORT', 'root .env');
    const apiPortResult = validatePortValue(apiEnv.DB_PORT, 'DB_PORT', 'apps/api/.env');

    if (!rootPortResult.ok) {
      problems.push(rootPortResult.error);
      fixes.push(rootPortResult.fix);
    } else {
      rootPort = rootPortResult.port;
    }

    if (!apiPortResult.ok) {
      problems.push(apiPortResult.error);
      fixes.push(apiPortResult.fix);
    } else {
      apiPort = apiPortResult.port;
    }

    if (rootPort !== null && apiPort !== null) {
      if (rootPort === apiPort) {
        lines.push(`[OK] Ports match: ${rootPort}`);
      } else {
        problems.push(
          `Port mismatch: root POSTGRES_PORT (${rootPort}) does not match apps/api/.env DB_PORT (${apiPort}).`
        );
        fixes.push(
          'Set POSTGRES_PORT in root .env and DB_PORT in apps/api/.env to the same unused port, then run docker compose up -d postgres.'
        );
      }
    }

    const pgDb = (rootEnv.POSTGRES_DB || '').trim();
    const apiDb = (apiEnv.DB_NAME || '').trim();
    if (!pgDb) {
      problems.push('POSTGRES_DB is missing in root .env.');
      fixes.push('Set POSTGRES_DB in root .env (e.g. bhatbhateni_checkout).');
    }
    if (!apiDb) {
      problems.push('DB_NAME is missing in apps/api/.env.');
      fixes.push('Set DB_NAME in apps/api/.env to match POSTGRES_DB in root .env.');
    }
    if (pgDb && apiDb) {
      if (pgDb === apiDb) {
        lines.push(`[OK] Database names match: ${pgDb}`);
      } else {
        problems.push(`Database name mismatch: POSTGRES_DB (${pgDb}) vs DB_NAME (${apiDb}).`);
        fixes.push('Set POSTGRES_DB in root .env and DB_NAME in apps/api/.env to the same name.');
      }
    }

    const pgUser = (rootEnv.POSTGRES_USER || '').trim();
    const apiUser = (apiEnv.DB_USER || '').trim();
    if (!pgUser) {
      problems.push('POSTGRES_USER is missing in root .env.');
      fixes.push('Set POSTGRES_USER in root .env (e.g. bhatbhateni_dev).');
    }
    if (!apiUser) {
      problems.push('DB_USER is missing in apps/api/.env.');
      fixes.push('Set DB_USER in apps/api/.env to match POSTGRES_USER in root .env.');
    }
    if (pgUser && apiUser) {
      if (pgUser === apiUser) {
        lines.push(`[OK] Database users match: ${pgUser}`);
      } else {
        problems.push(`Database user mismatch: POSTGRES_USER (${pgUser}) vs DB_USER (${apiUser}).`);
        fixes.push('Set POSTGRES_USER in root .env and DB_USER in apps/api/.env to the same user.');
      }
    }

    const pgPassword = rootEnv.POSTGRES_PASSWORD ?? '';
    const apiPassword = apiEnv.DB_PASSWORD ?? '';
    if (!pgPassword) {
      problems.push('POSTGRES_PASSWORD is missing in root .env.');
      fixes.push('Set POSTGRES_PASSWORD in root .env.');
    }
    if (!apiPassword) {
      problems.push('DB_PASSWORD is missing in apps/api/.env.');
      fixes.push('Set DB_PASSWORD in apps/api/.env to match POSTGRES_PASSWORD in root .env.');
    }
    if (pgPassword && apiPassword) {
      if (pgPassword === apiPassword) {
        lines.push('[OK] Database passwords match (value hidden).');
      } else {
        problems.push('Database passwords do not match between root .env and apps/api/.env.');
        fixes.push(
          'Make POSTGRES_PASSWORD in root .env and DB_PASSWORD in apps/api/.env identical.'
        );
      }
    }

    const rawHost = (apiEnv.DB_HOST || '').trim();
    if (!rawHost) {
      problems.push('DB_HOST is missing in apps/api/.env.');
      fixes.push('Set DB_HOST=127.0.0.1 in apps/api/.env.');
    } else {
      dbHost = rawHost;
      if (dbHost !== '127.0.0.1') {
        lines.push(`[WARN] DB_HOST is ${dbHost}; Docker Compose binds PostgreSQL to 127.0.0.1.`);
      }
    }

    const portsToCheck = new Set();
    if (rootPort !== null) {
      portsToCheck.add(rootPort);
    }
    if (apiPort !== null) {
      portsToCheck.add(apiPort);
    }

    if (platform === 'win32' && portsToCheck.size > 0) {
      try {
        const netshOut = getWindowsExcludedRanges();
        const ranges = parseExcludedPortRanges(netshOut);
        let anyReserved = false;

        for (const portToCheck of portsToCheck) {
          const hit = findReservedRangeForPort(portToCheck, ranges);
          if (hit) {
            anyReserved = true;
            problems.push(
              `Port ${portToCheck} falls inside a Windows reserved TCP range (${hit.start}-${hit.end}).`
            );
            fixes.push(
              `Windows can move reserved TCP ranges after a restart. Pick a port above 10000 outside every listed range in netsh, set both POSTGRES_PORT and DB_PORT to it, and run docker compose up -d postgres.`
            );
          }
        }

        if (!anyReserved) {
          lines.push(
            `[OK] Windows reserved TCP ranges checked (${ranges.length} ranges): no port conflict.`
          );
        }
      } catch {
        lines.push('[WARN] Could not read Windows reserved TCP ranges via netsh.');
      }
    }
  }

  try {
    const dockerOut = getDockerPorts();
    const mappings = parseDockerPortMappings(dockerOut);
    const pgMappings = mappings.filter(
      (entry) => entry.containerPort === 5432 && entry.protocol === 'tcp'
    );
    const expectedDockerPort = rootPort ?? apiPort;

    if (pgMappings.length === 0) {
      problems.push(
        `Docker check (${CONTAINER_NAME}): container is running but publishes no port (or is stopped without a published port).`
      );
      fixes.push(
        'Ensure POSTGRES_PORT matches DB_PORT in both .env files, then run docker compose up -d postgres so the container is recreated with its port mapping.'
      );
    } else if (expectedDockerPort !== null) {
      const exactMatch = pgMappings.some(
        (entry) => entry.hostIp === '127.0.0.1' && entry.hostPort === expectedDockerPort
      );
      if (exactMatch) {
        lines.push(`[OK] Docker publishes 127.0.0.1:${expectedDockerPort} -> 5432/tcp.`);
      } else {
        const publishedList = pgMappings
          .map((entry) => `${entry.hostIp}:${entry.hostPort}`)
          .join(', ');
        problems.push(
          `Docker publishes ${publishedList} instead of 127.0.0.1:${expectedDockerPort}.`
        );
        fixes.push(
          `Run docker compose up -d postgres from the repository root so ${CONTAINER_NAME} publishes 127.0.0.1:${expectedDockerPort}.`
        );
      }
    } else {
      const publishedList = pgMappings
        .map((entry) => `${entry.hostIp}:${entry.hostPort}`)
        .join(', ');
      lines.push(`[INFO] Docker currently publishes: ${publishedList} -> 5432/tcp.`);
    }
  } catch (error) {
    const errText = `${error?.message || ''} ${error?.stderr || ''}`;
    if (error?.code === 'ENOENT') {
      lines.push('[INFO] Docker port check skipped (docker CLI not found).');
    } else if (/no such container/i.test(errText)) {
      lines.push(
        `[INFO] Docker port check skipped (container ${CONTAINER_NAME} does not exist yet).`
      );
    } else {
      lines.push(`[INFO] Docker port check skipped (${error?.code || 'docker unavailable'}).`);
    }
  }

  if (apiPort !== null && apiEnv) {
    const tcp = await checkTcpConnection(dbHost, apiPort);
    if (tcp.reachable) {
      lines.push(`[OK] Database is reachable at ${dbHost}:${apiPort}.`);
    } else {
      problems.push(`Database is not reachable at ${dbHost}:${apiPort} (${tcp.code}).`);
      fixes.push(
        `Start PostgreSQL with docker compose up -d postgres and confirm port ${apiPort} is published and not blocked.`
      );
    }
  }

  const uniqueFixes = [...new Set(fixes)];

  if (problems.length > 0) {
    lines.push('');
    lines.push('Problems found:');
    for (const problem of problems) {
      lines.push(`  - ${problem}`);
    }
    lines.push('');
    lines.push('Suggested fixes:');
    for (const fix of uniqueFixes) {
      lines.push(`  - ${fix}`);
    }
  }

  return {
    ok: problems.length === 0,
    exitCode: problems.length === 0 ? 0 : 1,
    lines,
    problems,
    fixes: uniqueFixes
  };
}

async function main() {
  const { rootEnvPath, apiEnvPath } = parseCliArgs(process.argv.slice(2));
  const result = await runEnvCheck({ rootEnvPath, apiEnvPath });
  for (const line of result.lines) {
    console.log(line);
  }
  process.exitCode = result.exitCode;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(`[env:check] ${error.message}`);
    process.exitCode = 1;
  });
}
