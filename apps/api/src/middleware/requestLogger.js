import morgan from 'morgan';

// Strip query strings so tokens or sensitive params are never written to logs.
morgan.token('path-only', (req) => req.originalUrl.split('?')[0]);

export const requestLogger = morgan(
  ':method :path-only :status :res[content-length] - :response-time ms'
);
