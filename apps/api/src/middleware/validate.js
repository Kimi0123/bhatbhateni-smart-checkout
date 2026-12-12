import { AppError } from '../utils/AppError.js';

function formatZodIssues(issues) {
  // Only expose field paths and messages; never echo submitted values or passwords.
  return issues.map((issue) => ({
    path: issue.path.join('.') || 'input',
    message: issue.message
  }));
}

export function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
      return next(
        new AppError(
          400,
          'VALIDATION_ERROR',
          'Request validation failed',
          formatZodIssues(parsed.error.issues)
        )
      );
    }

    req.body = parsed.data;
    return next();
  };
}

export function validateQuery(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.query);

    if (!parsed.success) {
      return next(
        new AppError(
          400,
          'VALIDATION_ERROR',
          'Query validation failed',
          formatZodIssues(parsed.error.issues)
        )
      );
    }

    req.validatedQuery = parsed.data;
    return next();
  };
}

export function validateParams(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.params);

    if (!parsed.success) {
      return next(
        new AppError(
          400,
          'VALIDATION_ERROR',
          'Path parameter validation failed',
          formatZodIssues(parsed.error.issues)
        )
      );
    }

    req.validatedParams = parsed.data;
    return next();
  };
}
