import { defineConfig } from 'vitest/config';

// End-to-end tests start the whole app and call it over HTTP (test/**/*.e2e-spec.ts)
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    // Starts one PostGIS container for the run (campus tests read a real database)
    globalSetup: ['test/support/global-setup.ts'],
    // ConfigModule validates the env at startup; every test swaps the database (a fake or the
    // container), so this URL only has to be well formed (port 1: nothing ever listens there)
    // REDIS_URL: same idea; the auth tests swap in a Redis container, nothing else connects
    env: {
      DATABASE_URL: 'postgres://pulse_app:unused@127.0.0.1:1/pulse',
      REDIS_URL: 'redis://127.0.0.1:1',
      OTP_PEPPER: 'e2e-otp-pepper-not-a-secret-0123456789abcdefgh',
      JWT_SECRET: 'e2e-jwt-secret-not-a-secret-0123456789abcdefgh',
      AUTHENTICATOR_KEY: 'e2e-authenticator-key-not-a-secret-0123456789ab',
      APP_ORIGIN: 'http://localhost:3000',
      // The default. Pinned, or a developer's own .env (/api/auth) would change the cookies
      REFRESH_COOKIE_PATH: '/auth',
      // As behind Caddy; the health test checks X-Forwarded-For is read one hop deep
      TRUST_PROXY: '1',
    },
  },
});
