import { USER_ROLES } from '../modules/users/user.model.js';
import { AppError } from '../utils/AppError.js';

const VALID_ROLES = new Set(USER_ROLES);

export function authorize(...roles) {
  if (roles.length === 0) {
    throw new Error('authorize() requires at least one role');
  }

  for (const role of roles) {
    if (typeof role !== 'string' || !VALID_ROLES.has(role)) {
      throw new Error(`Invalid role passed to authorize(): "${String(role)}"`);
    }
  }

  const allowedRoles = new Set(roles);

  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
    }

    if (!allowedRoles.has(req.user.role)) {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to access this resource')
      );
    }

    return next();
  };
}
