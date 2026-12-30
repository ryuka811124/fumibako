import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 8021);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    viewport: { width: 1440, height: 900 },
    // the Chrome already on the machine; set E2E_CHANNEL=chromium for Playwright's own browser
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    launchOptions: { args: ['--lang=ja'] },
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'npx tsx server/main.ts',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://fumibako@localhost:5439/fumibako_e2e',
      MEILI_INDEX: 'fumibako_e2e',
      FUMIBAKO_VAR_DIR: 'var/e2e',
      FUMIBAKO_SCHEDULER: '0',
      FUMIBAKO_TODAY: '2026-12-30',
      MAIL_MODE: 'off'
    }
  }
});
