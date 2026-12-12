import { AppError } from '../utils/AppError.js';

export function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
      // Only expose field paths and messages; never echo submitted values or passwords.
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'body',
        message: issue.message
      }));

      return next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
    }

    req.body = parsed.data;
    return next();
  };
}
