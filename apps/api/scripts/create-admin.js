import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import argon2 from 'argon2';
import { UniqueConstraintError } from 'sequelize';
import { env } from '../src/config/env.js';
import { sequelize } from '../src/db/index.js';
import { registerSchema } from '../src/modules/auth/auth.schemas.js';
import { ARGON2_OPTIONS } from '../src/modules/auth/auth.service.js';
import { User } from '../src/modules/users/user.model.js';

export class AdminCreationCancelledError extends Error {
  constructor(message = 'Admin creation cancelled.') {
    super(message);
    this.name = 'AdminCreationCancelledError';
  }
}

export function assertNoCliArgs(args) {
  if (args.length > 0) {
    throw new Error(
      'Do not pass arguments or passwords on the command line. Run without arguments and enter details interactively.'
    );
  }
}

function createPipedLineReader(input) {
  let buffer = '';
  let ended = false;
  const lines = [];
  const waiters = [];

  function flushLines() {
    while (waiters.length > 0 && lines.length > 0) {
      const resolve = waiters.shift();
      resolve(lines.shift());
    }
  }

  function onData(chunk) {
    buffer += chunk.toString('utf8');
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() ?? '';
    lines.push(...parts);
    flushLines();
  }

  function onEnd() {
    ended = true;
    if (buffer.length > 0) {
      lines.push(buffer);
      buffer = '';
    }
    flushLines();
    while (waiters.length > 0) {
      const resolve = waiters.shift();
      resolve(null);
    }
  }

  input.on('data', onData);
  input.on('end', onEnd);
  input.resume();

  return {
    nextLine() {
      if (lines.length > 0) {
        return Promise.resolve(lines.shift());
      }
      if (ended) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    },
    close() {
      input.off('data', onData);
      input.off('end', onEnd);
      input.pause();
    }
  };
}

export async function promptVisibleLine(
  promptText,
  input = process.stdin,
  output = process.stdout
) {
  const rl = readline.createInterface({
    input,
    output,
    terminal: Boolean(input.isTTY)
  });

  return new Promise((resolve, reject) => {
    let settled = false;

    const handleSigint = () => {
      if (settled) return;
      settled = true;
      output.write('\n');
      rl.close();
      reject(new AdminCreationCancelledError());
    };

    rl.once('SIGINT', handleSigint);

    rl.question(promptText, (answer) => {
      if (settled) return;
      settled = true;
      rl.off('SIGINT', handleSigint);
      rl.close();
      resolve(answer);
    });
  });
}

export async function promptHidden(promptText, input = process.stdin, output = process.stdout) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Hidden prompt requires a TTY stream.');
  }

  output.write(promptText);
  const wasRaw = Boolean(input.isRaw);
  input.setRawMode(true);
  input.resume();

  return new Promise((resolve, reject) => {
    let value = '';
    let settled = false;

    const cleanup = () => {
      input.off('data', onData);
      input.off('error', onError);
      input.off('end', onEnd);
      try {
        input.setRawMode(wasRaw);
      } catch {
        // Ignore if stream was already destroyed.
      }
      input.pause();
    };

    const finishError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      output.write('\n');
      reject(error);
    };

    const finishSuccess = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      output.write('\n');
      resolve(result);
    };

    const onError = (error) => finishError(error);
    const onEnd = () => finishError(new AdminCreationCancelledError());

    const onData = (chunk) => {
      const text = chunk.toString('utf8');

      for (const ch of text) {
        const code = ch.charCodeAt(0);

        if (code === 3) {
          finishError(new AdminCreationCancelledError());
          return;
        }

        if (code === 4) {
          finishError(new AdminCreationCancelledError());
          return;
        }

        if (ch === '\r' || ch === '\n') {
          finishSuccess(value);
          return;
        }

        if (code === 127 || code === 8) {
          value = value.slice(0, -1);
          continue;
        }

        if (code >= 32) {
          value += ch;
        }
      }
    };

    input.on('data', onData);
    input.on('error', onError);
    input.on('end', onEnd);
  });
}

export async function createAdmin({ name, email, password, confirmPassword }) {
  if (password !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  const parsed = registerSchema.safeParse({ name, email, password });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Validation failed: ${details}`);
  }

  const existing = await User.findOne({ where: { email: parsed.data.email } });
  if (existing) {
    throw new Error(`Refusing to overwrite existing user for email "${parsed.data.email}".`);
  }

  const passwordHash = await argon2.hash(parsed.data.password, ARGON2_OPTIONS);

  try {
    const admin = await User.create({
      name: parsed.data.name,
      email: parsed.data.email,
      password_hash: passwordHash,
      role: 'admin',
      is_active: true
    });

    return admin.toJSON();
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw new Error(`Refusing to overwrite existing user for email "${parsed.data.email}".`, {
        cause: error
      });
    }
    throw error;
  }
}

export async function runCreateAdminCli(
  argv = process.argv.slice(2),
  input = process.stdin,
  output = process.stdout
) {
  assertNoCliArgs(argv);

  output.write(`[admin:create] Target database: ${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}\n`);

  let name;
  let email;
  let password;
  let confirmPassword;

  if (input.isTTY && typeof input.setRawMode === 'function') {
    name = await promptVisibleLine('Name: ', input, output);
    email = await promptVisibleLine('Email: ', input, output);
    password = await promptHidden('Password: ', input, output);
    confirmPassword = await promptHidden('Confirm password: ', input, output);
  } else {
    const reader = createPipedLineReader(input);
    try {
      output.write('Name: ');
      name = await reader.nextLine();
      output.write('Email: ');
      email = await reader.nextLine();
      output.write('Password: ');
      password = await reader.nextLine();
      output.write('Confirm password: ');
      confirmPassword = await reader.nextLine();
    } finally {
      reader.close();
    }

    if ([name, email, password, confirmPassword].some((value) => value === null)) {
      throw new AdminCreationCancelledError('Incomplete input provided.');
    }
  }

  const admin = await createAdmin({ name, email, password, confirmPassword });
  output.write(`[admin:create] Created admin user "${admin.email}" (${admin.id}).\n`);
  return admin;
}

const isMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    await runCreateAdminCli();
  } catch (error) {
    console.error(`[admin:create] ${error.message}`);
    process.exitCode = 1;
  } finally {
    await sequelize.close().catch(() => {});
  }
}
