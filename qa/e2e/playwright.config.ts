import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './support/env';

/**
 * Bậc 5 (system) và Bậc 6 (acceptance) chạy trên chính stack `docker compose`, đi qua nginx như người dùng thật.
 * Xem docs/kiem-thu.md.
 *
 * Chạy tuần tự (workers = 1): các spec dùng chung một DB, cùng IP với giới hạn tốc độ của nginx (30 r/s),
 * và OTP có cooldown 30 giây cho mỗi số điện thoại.
 */
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['junit', { outputFile: 'reports/junit-e2e.xml' }],
  ],
  use: {
    baseURL: BASE_URL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'system', testDir: './tests/system', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'acceptance', testDir: './tests/acceptance', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
});
