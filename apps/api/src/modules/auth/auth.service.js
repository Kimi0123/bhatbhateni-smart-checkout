import crypto from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { UniqueConstraintError } from 'sequelize';
import { env } from '../../config/env.js';
import { sequelize } from '../../db/index.js';
import { AppError } from '../../utils/AppError.js';
import { User } from '../users/user.model.js';
import { REFRESH_TOKEN_TTL_MS } from './auth.cookies.js';
import { RefreshToken } from './refreshToken.model.js';

// Explicit Argon2id parameters meeting/exceeding OWASP minimum guidance (19 MiB, 2 iterations, 1 thread).
export const ARGON2_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1
});

export const JWT_EXPIRES_IN = '15m';
export const JWT_EXPIRES_IN_SECONDS = 900;
export const JWT_SIGN_OPTIONS = Object.freeze({
  algorithm: 'HS256',
  expiresIn: JWT_EXPIRES_IN
});
export const JWT_VERIFY_OPTIONS = Object.freeze({
  algorithms: ['HS256']
});

// Precomputed with the exact same Argon2id parameters so unknown-email logins still perform full verification work.
const DUMMY_PASSWORD_HASH = await argon2.hash(
  'dummy-timing-protection-password-not-for-login',
  ARGON2_OPTIONS
);

function isDuplicateEmailError(error) {
  return error instanceof UniqueConstraintError && error.original?.constraint === 'users_email_key';
}

export function generateRefreshToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashRefreshToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function signAccessToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, env.JWT_SECRET, JWT_SIGN_OPTIONS);
}

async function acquireFamilyLock(familyId, transaction) {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:familyId, 0));', {
    replacements: { familyId },
    transaction
  });
}

export async function registerCustomer({ name, email, password }) {
  const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);

  try {
    const user = await User.create({
      name,
      email,
      password_hash: passwordHash,
      role: 'customer',
      is_active: true
    });

    return user.toJSON();
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }
    throw error;
  }
}

export async function loginUser({ email, password, client_type = 'web' }) {
  const user = await User.findOne({
    where: { email },
    attributes: { include: ['password_hash'] }
  });

  const hashToVerify = user ? user.password_hash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await argon2.verify(hashToVerify, password);

  if (!user || !passwordMatches || !user.is_active) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const refreshToken = generateRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await RefreshToken.create({
    user_id: user.id,
    family_id: crypto.randomUUID(),
    token_hash: tokenHash,
    client_type,
    expires_at: expiresAt
  });

  const accessToken = signAccessToken(user);

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresIn: JWT_EXPIRES_IN_SECONDS,
    user: user.toJSON(),
    refreshToken,
    refreshExpiresAt: expiresAt,
    refreshMaxAgeMs: REFRESH_TOKEN_TTL_MS,
    clientType: client_type
  };
}

export async function refreshSession(rawToken, expectedClientType = 'web') {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired refresh token');
  }

  const tokenHash = hashRefreshToken(rawToken);

  const outcome = await sequelize.transaction(async (transaction) => {
    const initialRow = await RefreshToken.findOne({
      where: { token_hash: tokenHash },
      transaction
    });

    if (!initialRow) {
      return { ok: false };
    }

    // Serialize all refresh, reuse revocation, and logout operations per token family.
    await acquireFamilyLock(initialRow.family_id, transaction);

    // Re-read the token row after acquiring the family lock so state reflects prior committed operations.
    const lockedToken = await RefreshToken.findOne({
      where: { token_hash: tokenHash },
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!lockedToken) {
      return { ok: false };
    }

    // Cross-mode attempts must not count as reuse or revoke the rightful client's family.
    if (lockedToken.client_type !== expectedClientType) {
      return { ok: false };
    }

    const now = new Date();

    if (lockedToken.used_at !== null) {
      await RefreshToken.update(
        { revoked_at: now },
        {
          where: {
            family_id: lockedToken.family_id,
            revoked_at: null
          },
          transaction
        }
      );
      return { ok: false };
    }

    if (lockedToken.revoked_at !== null || lockedToken.expires_at.getTime() <= now.getTime()) {
      return { ok: false };
    }

    const user = await User.findByPk(lockedToken.user_id, { transaction });
    if (!user || !user.is_active) {
      return { ok: false };
    }

    await lockedToken.update({ used_at: now }, { transaction });

    const nextRefreshToken = generateRefreshToken();
    const nextTokenHash = hashRefreshToken(nextRefreshToken);

    await RefreshToken.create(
      {
        user_id: user.id,
        family_id: lockedToken.family_id,
        token_hash: nextTokenHash,
        client_type: lockedToken.client_type,
        expires_at: lockedToken.expires_at
      },
      { transaction }
    );

    const accessToken = signAccessToken(user);
    const remainingMs = Math.max(0, lockedToken.expires_at.getTime() - now.getTime());

    return {
      ok: true,
      accessToken,
      refreshToken: nextRefreshToken,
      refreshExpiresAt: lockedToken.expires_at,
      refreshMaxAgeMs: remainingMs
    };
  });

  if (!outcome.ok) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired refresh token');
  }

  return {
    payload: {
      accessToken: outcome.accessToken,
      tokenType: 'Bearer',
      expiresIn: JWT_EXPIRES_IN_SECONDS
    },
    refreshToken: outcome.refreshToken,
    refreshExpiresAt: outcome.refreshExpiresAt,
    refreshMaxAgeMs: outcome.refreshMaxAgeMs
  };
}

export async function logoutSession(rawToken, expectedClientType = 'web') {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    return;
  }

  const tokenHash = hashRefreshToken(rawToken);

  await sequelize.transaction(async (transaction) => {
    const initialRow = await RefreshToken.findOne({
      where: { token_hash: tokenHash },
      transaction
    });

    if (!initialRow || initialRow.client_type !== expectedClientType) {
      return;
    }

    await acquireFamilyLock(initialRow.family_id, transaction);

    await RefreshToken.update(
      { revoked_at: new Date() },
      {
        where: {
          family_id: initialRow.family_id,
          revoked_at: null
        },
        transaction
      }
    );
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET, JWT_VERIFY_OPTIONS);
}
