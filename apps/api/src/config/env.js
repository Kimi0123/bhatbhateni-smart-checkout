import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const envPath = path.resolve(import.meta.dirname, '../../.env');
dotenv.config({ path: envPath, quiet: true });

const portSchema = (name) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .regex(/^\d+$/, `${name} must be a valid port number`)
    .transform(Number)
    .refine((port) => port >= 1 && port <= 65535, `${name} must be between 1 and 65535`);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: portSchema('PORT'),
  CORS_ORIGIN: z.string().trim().min(1, 'CORS_ORIGIN is required'),
  JSON_BODY_LIMIT: z.string().trim().min(1, 'JSON_BODY_LIMIT is required'),
  DB_HOST: z.string().trim().min(1, 'DB_HOST is required'),
  DB_PORT: portSchema('DB_PORT'),
  DB_NAME: z.string().trim().min(1, 'DB_NAME is required'),
  DB_USER: z.string().trim().min(1, 'DB_USER is required'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required')
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');

  console.error(
    `[api] Invalid or missing environment variables (expected in apps/api/.env or process.env):\n${details}`
  );
  process.exit(1);
}

export const env = Object.freeze({
  ...parsed.data,
  CORS_ORIGINS: parsed.data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
});
