import { AppError } from '../utils/AppError.js';
import { User } from '../modules/users/user.model.js';
import { verifyAccessToken } from '../modules/auth/auth.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization;

  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required'));
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required'));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token'));
  }

  if (typeof payload?.id !== 'string' || !UUID_REGEX.test(payload.id)) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token'));
  }

  try {
    // Reload user from DB so role and active status always reflect current database state.
    const user = await User.findByPk(payload.id);

    if (!user || !user.is_active) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token'));
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function optionalAuthenticate(req, res, next) {
  if (req.headers.authorization === undefined) {
    req.user = null;
    return next();
  }

  return authenticate(req, res, next);
}
