import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { UniqueConstraintError } from 'sequelize';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { User } from '../users/user.model.js';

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

export async function loginUser({ email, password }) {
  const user = await User.findOne({
    where: { email },
    attributes: { include: ['password_hash'] }
  });

  const hashToVerify = user ? user.password_hash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await argon2.verify(hashToVerify, password);

  if (!user || !passwordMatches || !user.is_active) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const accessToken = jwt.sign({ id: user.id, role: user.role }, env.JWT_SECRET, JWT_SIGN_OPTIONS);

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresIn: JWT_EXPIRES_IN_SECONDS,
    user: user.toJSON()
  };
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET, JWT_VERIFY_OPTIONS);
}
