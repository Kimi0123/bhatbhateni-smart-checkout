import { z } from 'zod';
import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH } from '../users/user.model.js';
import { CLIENT_TYPES } from './refreshToken.model.js';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const REFRESH_TOKEN_INPUT_MAX_LENGTH = 512;

export const registerSchema = z
  .object({
    name: z
      .string({ error: 'Name is required' })
      .trim()
      .min(1, 'Name cannot be blank')
      .max(NAME_MAX_LENGTH, `Name must be at most ${NAME_MAX_LENGTH} characters`),
    email: z
      .string({ error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Email must be a valid email address')
      .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`),
    password: z
      .string({ error: 'Password is required' })
      .min(
        PASSWORD_MIN_LENGTH,
        `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters`
      )
      .max(
        PASSWORD_MAX_LENGTH,
        `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters`
      )
  })
  .strict();

export const loginSchema = z
  .object({
    email: z
      .string({ error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Email must be a valid email address')
      .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`),
    password: z
      .string({ error: 'Password is required' })
      .min(1, 'Password is required')
      .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
    client_type: z.enum(CLIENT_TYPES).optional().default('web')
  })
  .strict();

export const refreshTokenBodySchema = z
  .object({
    refresh_token: z
      .string({ error: 'refresh_token must be a string' })
      .trim()
      .min(1, 'refresh_token cannot be blank')
      .max(
        REFRESH_TOKEN_INPUT_MAX_LENGTH,
        `refresh_token must be at most ${REFRESH_TOKEN_INPUT_MAX_LENGTH} characters`
      )
      .optional()
  })
  .strict()
  .optional();
