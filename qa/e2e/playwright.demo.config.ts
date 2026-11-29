import { defineConfig } from '@playwright/test';
import { BASE_URL } from './support/env';

/**
 * Video demo (demo/KICH-BAN-DEMO.md), tách khỏi bộ kiểm thử: `npx playwright test` thường không chạy file *.demo.ts.
 * Mặc định không cửa sổ (xuất video); `npm run demo` thêm --headed để trình chiếu trực tiếp.
 */
export default defineConfig({
  testDir: './demo',
  testMatch: /.*\.demo\.ts$/,
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 40 * 60_000,
  expect: { timeout: 20_000 },
  outputDir: 'demo-output/.test-results',
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    launchOptions: { args: ['--hide-scrollbars'] },
  },
});
