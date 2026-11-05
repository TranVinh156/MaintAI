import { test as base, expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { MaintaiApi, type ApiAlert } from './api';

/**
 * Fixture chung:
 * - `api`: helper API (một phiên cho cả worker để nhớ token KTV, tránh cooldown OTP).
 * - `freshAlert`: Given "có một cảnh báo mới thật" (ingest HDF qua nginx); tự đóng lại sau test.
 * - `actor(name)`: mở thêm một trình duyệt độc lập cho vai trò thứ hai (trưởng ca + KTV trong cùng kịch bản).
 * - Mọi trang (cả `page` mặc định và `actor`) bị theo dõi: lỗi JS không bắt được hoặc API trả 5xx làm test đỏ.
 */
interface Fixtures {
  /** Khu ưu tiên chọn máy cho `freshAlert` (đổi bằng `test.use({ alertArea: 'Khu B' })`). */
  alertArea: string;
  supToken: string;
  freshAlert: ApiAlert;
  actor: (name: string, options?: BrowserContextOptions) => Promise<Page>;
}

interface WorkerFixtures { api: MaintaiApi }

function watch(page: Page, name: string, problems: string[]) {
  page.on('pageerror', e => problems.push(`[${name}] lỗi JS: ${e.message}`));
  page.on('response', r => {
    if (r.url().includes('/api/') && r.status() >= 500) problems.push(`[${name}] ${r.request().method()} ${new URL(r.url()).pathname} → ${r.status()}`);
  });
}

async function newActor(browser: Browser, options: BrowserContextOptions | undefined, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', ...options });
  return { context, page: await context.newPage() };
}

const problems: string[] = [];

export const test = base.extend<Fixtures & { _guard: void }, WorkerFixtures>({
  api: [async ({}, use) => {
    const api = await MaintaiApi.open();
    await use(api);
    await api.dispose();
  }, { scope: 'worker' }],

  supToken: async ({ api }, use) => { await use(await api.supervisorToken()); },

  alertArea: ['Khu A', { option: true }],

  freshAlert: async ({ api, supToken, alertArea }, use) => {
    const alert = await api.raiseAlert(supToken, alertArea);
    await use(alert);
    await api.closeAlert(alert.id);
  },

  actor: async ({ browser, baseURL }, use, testInfo) => {
    const opened: { name: string; context: Awaited<ReturnType<typeof newActor>>['context'] }[] = [];
    await use(async (name, options) => {
      const { context, page } = await newActor(browser, options, baseURL);
      watch(page, name, problems);
      opened.push({ name, context });
      return page;
    });
    for (const { name, context } of opened) {
      if (testInfo.status !== testInfo.expectedStatus) {
        for (const [i, p] of context.pages().entries()) {
          await testInfo.attach(`${name}-${i}.png`, { body: await p.screenshot({ fullPage: true }).catch(() => Buffer.alloc(0)), contentType: 'image/png' });
        }
      }
      await context.close();
    }
  },

  _guard: [async ({ page }, use) => {
    problems.length = 0;
    watch(page, 'page', problems);
    await use();
    expect(problems, 'trình duyệt gặp lỗi JS hoặc API 5xx trong khi chạy kịch bản').toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Ghi một bước Given/When/Then vào báo cáo Playwright. */
export const given = (title: string, body: () => Promise<void>) => test.step(`Given ${title}`, body);
export const when = (title: string, body: () => Promise<void>) => test.step(`When ${title}`, body);
export const then = (title: string, body: () => Promise<void>) => test.step(`Then ${title}`, body);
