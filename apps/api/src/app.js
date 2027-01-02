import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { requestLogger } from './middleware/requestLogger.js';
import { notFoundHandler } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createCategoriesRouter } from './modules/catalogue/categories.routes.js';
import { createProductsRouter } from './modules/catalogue/products.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { createInventoryRouter } from './modules/inventory/inventory.routes.js';
import { createSessionsRouter } from './modules/sessions/sessions.routes.js';
import { AppError } from './utils/AppError.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        if (!origin || env.CORS_ORIGINS.includes(origin)) {
          return callback(null, true);
        }
        return callback(new AppError(403, 'CORS_FORBIDDEN', 'Origin not allowed by CORS'));
      }
    })
  );
  app.use(requestLogger);
  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));

  app.use('/api/v1/health', healthRouter);
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/categories', createCategoriesRouter());
  app.use('/api/v1/products', createProductsRouter());
  app.use('/api/v1/inventory', createInventoryRouter());
  app.use('/api/v1/sessions', createSessionsRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
