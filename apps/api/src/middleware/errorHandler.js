import { AppError } from '../utils/AppError.js';

const CLIENT_ERROR_DEFAULTS = Object.freeze({
  400: { code: 'BAD_REQUEST', message: 'Bad request' },
  401: { code: 'UNAUTHORIZED', message: 'Unauthorized' },
  403: { code: 'FORBIDDEN', message: 'Forbidden' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  405: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' },
  409: { code: 'CONFLICT', message: 'Conflict' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload exceeds the allowed size limit' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported media type' },
  422: { code: 'UNPROCESSABLE_ENTITY', message: 'Unprocessable entity' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests' }
});

export function errorHandler(err, _req, res, _next) {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      status: 'error',
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the allowed size limit'
      }
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      status: 'error',
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body'
      }
    });
  }

  const rawStatus = Number.isInteger(err?.statusCode)
    ? err.statusCode
    : Number.isInteger(err?.status)
      ? err.status
      : 500;
  const statusCode = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  if (err instanceof AppError) {
    const errorPayload = {
      code: err.code,
      message: err.message
    };
    if (err.details !== undefined) {
      errorPayload.details = err.details;
    }

    return res.status(statusCode).json({
      status: 'error',
      error: errorPayload
    });
  }

  if (statusCode >= 400 && statusCode < 500) {
    const fallback = CLIENT_ERROR_DEFAULTS[statusCode] || {
      code: 'CLIENT_ERROR',
      message: 'Request could not be processed'
    };

    return res.status(statusCode).json({
      status: 'error',
      error: {
        code: fallback.code,
        message: fallback.message
      }
    });
  }

  console.error('[api] Unhandled server error:', err?.message || 'Unknown error');

  return res.status(500).json({
    status: 'error',
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error'
    }
  });
}
