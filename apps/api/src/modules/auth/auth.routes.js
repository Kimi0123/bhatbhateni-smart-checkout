import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validateBody } from '../../middleware/validate.js';
import { login, logout, me, refresh, register } from './auth.controller.js';
import { createLoginRateLimiter, createRegisterRateLimiter } from './auth.rateLimiters.js';
import { loginSchema, refreshTokenBodySchema, registerSchema } from './auth.schemas.js';

export function createAuthRouter() {
  const router = Router();
  const registerRateLimiter = createRegisterRateLimiter();
  const loginRateLimiter = createLoginRateLimiter();

  router.post('/register', registerRateLimiter, validateBody(registerSchema), register);
  router.post('/login', loginRateLimiter, validateBody(loginSchema), login);
  router.post('/refresh', validateBody(refreshTokenBodySchema), refresh);
  router.post('/logout', validateBody(refreshTokenBodySchema), logout);
  router.get('/me', authenticate, me);

  return router;
}
