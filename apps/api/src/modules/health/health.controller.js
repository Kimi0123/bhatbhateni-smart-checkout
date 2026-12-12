import { sequelize } from '../../db/index.js';

export async function getHealth(_req, res) {
  const timestamp = new Date().toISOString();

  try {
    await sequelize.authenticate();

    return res.status(200).json({
      status: 'ok',
      service: 'bhatbhateni-smart-checkout-api',
      database: 'connected',
      timestamp
    });
  } catch {
    return res.status(503).json({
      status: 'error',
      service: 'bhatbhateni-smart-checkout-api',
      database: 'disconnected',
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database connection unavailable'
      },
      timestamp
    });
  }
}
