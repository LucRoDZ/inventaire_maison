import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env['E2E_BASE_URL'] ?? 'http://localhost:3000';
/** Owner of the e2e database (superuser of the test cluster): migrations and test fixtures. */
const databaseUrl =
  process.env['E2E_DATABASE_URL'] ?? 'postgres://test:test@localhost:5432/inventaire_e2e';
/** The application runs as its own role, under row-level security, as in production. */
const appDatabaseUrl = (() => {
  const url = new URL(databaseUrl);
  url.username = 'inventaire_e2e_app';
  url.password = 'inventaire-e2e-app';
  return url.toString();
})();

const offPort = 4010;

export const ADMIN_USERNAME = 'admin';
export const ADMIN_PASSWORD = 'E2e-Gestion-Mot-2026!';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  // A login or a page can take over 5 s when the browsers and the API share a loaded machine.
  expect: { timeout: 15_000 },
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'] } },
    { name: 'webkit-mobile', use: { ...devices['iPhone 14'] } },
  ],
  webServer: [
    {
      // Open Food Facts stand-in: the API is pointed at it, nothing leaves the machine.
      command: 'node e2e/fixtures/off-server.mjs',
      cwd: '..',
      url: `http://127.0.0.1:${offPort}/ready`,
      reuseExistingServer: !process.env['CI'],
      env: { OFF_FIXTURE_PORT: String(offPort) },
    },
    {
      command: 'node e2e/reset-db.mjs && npm run build && npm run start',
      cwd: '..',
      url: `${baseURL}/api/health`,
      reuseExistingServer: !process.env['CI'],
      timeout: 240_000,
      env: {
        DATABASE_URL: appDatabaseUrl,
        DATABASE_MIGRATION_URL: databaseUrl,
        SESSION_SECRET: 'e2e-session-secret-e2e-session-secret-00',
        ADMIN_USERNAME,
        ADMIN_PASSWORD,
        OFF_USER_AGENT: 'InventaireMaison-E2E/1.0',
        // Every test comes from the same IP and polls the API: the production limit (300 a minute)
        // would answer 429 to a login in the middle of the run.
        RATE_LIMIT_PER_MINUTE: '100000',
        OFF_BASE_URL: `http://127.0.0.1:${offPort}`,
        // Replaces the camera by codes pushed with window.__e2eScan (never set in production builds).
        NEXT_PUBLIC_E2E: '1',
      },
    },
  ],
});
