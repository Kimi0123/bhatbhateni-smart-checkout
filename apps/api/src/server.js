import { env } from './config/env.js';
import { createApp } from './app.js';
import { sequelize } from './db/index.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`[api] Listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal) {
  console.log(`[api] Received ${signal}, shutting down...`);
  server.close(async () => {
    try {
      await sequelize.close();
    } catch (error) {
      console.error('[api] Error closing database connection:', error.message);
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
