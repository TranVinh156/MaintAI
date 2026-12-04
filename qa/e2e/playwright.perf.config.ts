import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './support/env';

/**
 * Phép đo hiệu năng (docs/kiem-thu.md §6.1), tách khỏi bộ kiểm thử: `npx playwright test` thường không chạy *.perf.ts.
 * Chạy tay trên stack E2E: `npm run perf` (xem đầu file perf/alert-latency.perf.ts cho các biến môi trường).
 */
export default defineConfig({
  testDir: './perf',
  testMatch: /.*\.perf\.ts$/,
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results/perf',
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
});
