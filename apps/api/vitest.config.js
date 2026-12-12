import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    exclude: ['tests/integration/**'],
    env: {
      NODE_ENV: 'test',
      PORT: '4000',
      CORS_ORIGIN: 'http://localhost:5173',
      JSON_BODY_LIMIT: '100kb',
      DB_HOST: '127.0.0.1',
      DB_PORT: '5432',
      DB_NAME: 'bhatbhateni_checkout_test',
      DB_USER: 'test_user',
      DB_PASSWORD: 'test_password',
      JWT_SECRET: 'test_only_jwt_secret_minimum_32_characters_long'
    }
  }
});
