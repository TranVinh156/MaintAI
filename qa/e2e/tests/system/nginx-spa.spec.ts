import { expect, test } from '../../support/fixtures';

// Bậc 5 — System: nginx là cổng vào duy nhất, phục vụ bản build FE cùng origin với /api.
test.describe('nginx phục vụ FE', () => {
  test('deep link mở được SPA và về màn đăng nhập (token chỉ nằm trong bộ nhớ)', async ({ page }) => {
    const res = await page.goto('/truong-ca/canh-bao/CB-0001');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  });

  test('index.html không bị cache, asset có hash được cache lâu dài, header bảo mật có mặt', async ({ page }) => {
    const assets: { url: string; cache: string | undefined }[] = [];
    page.on('response', r => { if (new URL(r.url()).pathname.startsWith('/assets/')) assets.push({ url: r.url(), cache: r.headers()['cache-control'] }); });

    const res = await page.goto('/');
    const headers = res!.headers();
    expect(headers['cache-control']).toBe('no-cache');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['server']).toBe('nginx'); // server_tokens off: không lộ phiên bản

    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
    expect(assets.length, 'trang phải tải JS/CSS từ /assets/').toBeGreaterThan(0);
    for (const a of assets) expect(a.cache, a.url).toContain('immutable');
  });

  test('đường dẫn /api/* lạ không rơi về index.html', async ({ request }) => {
    const res = await request.get('/api/khong-ton-tai');
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.headers()['content-type'] ?? '').not.toContain('text/html');
  });
});
