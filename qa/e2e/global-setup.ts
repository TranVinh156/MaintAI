import { request, type FullConfig } from '@playwright/test';
import { BASE_URL } from './support/env';

/**
 * Chờ stack compose sẵn sàng qua nginx: /api/health = 200 và trang FE trả index.html.
 * `docker compose up -d` trả về trước khi api healthy, nên CI có thể gọi thẳng `npx playwright test`.
 */
export default async function globalSetup(_config: FullConfig) {
  const timeoutMs = Number(process.env.E2E_STACK_TIMEOUT_MS ?? 240_000);
  const ctx = await request.newContext({ baseURL: BASE_URL });
  const deadline = Date.now() + timeoutMs;
  let last = '';
  try {
    while (Date.now() < deadline) {
      try {
        const health = await ctx.get('/api/health', { timeout: 5_000 });
        const index = await ctx.get('/', { timeout: 5_000 });
        if (health.ok() && index.ok() && (await index.text()).includes('<div id="root">')) return;
        last = `/api/health=${health.status()} /=${index.status()}`;
      } catch (e) {
        last = e instanceof Error ? e.message.split('\n')[0] : String(e);
      }
      await new Promise(r => setTimeout(r, 2_000));
    }
    throw new Error(`Stack MaintAI chưa sẵn sàng ở ${BASE_URL} sau ${timeoutMs / 1000}s (${last}). Chạy: docker compose up -d --build`);
  } finally {
    await ctx.dispose();
  }
}
