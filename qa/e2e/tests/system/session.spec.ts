import { TECH } from '../../support/env';
import { expect, test } from '../../support/fixtures';
import { errorBanner, loginSupervisor, loginTechnician, logout, mainNav } from '../../support/ui';

// Bậc 5 — System: đăng nhập thật qua nginx → api → PostgreSQL, rồi mở luồng SSE.
test.describe('phiên đăng nhập', () => {
  test('sai mật khẩu: hiện thông điệp của server và ở lại màn đăng nhập', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Tên đăng nhập').fill('truongca.a');
    await page.getByLabel('Mật khẩu').fill('sai-mat-khau');
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await expect(page.getByRole('alert')).toHaveText(/không đúng/i);
    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  });

  test('trưởng ca: tải dữ liệu thật và mở luồng SSE qua nginx', async ({ page }) => {
    const sse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/events/stream');
    await loginSupervisor(page);
    const stream = await sse;
    expect(stream.status()).toBe(200);
    expect(stream.headers()['content-type']).toContain('text/event-stream');
    // nginx không được buffer SSE (proxy_buffering off), nếu không sự kiện tới trễ hàng phút.
    expect(stream.headers()['x-accel-buffering'] ?? 'no').not.toBe('yes');

    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(errorBanner(page)).toBeHidden();
    await logout(page);
  });

  test('kỹ thuật viên: OTP (dev) vào thẳng danh sách việc, chỉ thấy menu của KTV', async ({ page }) => {
    await loginTechnician(page, TECH.son);
    await expect(page).toHaveURL(/\/ky-thuat-vien\/cong-viec$/);
    await expect(mainNav(page).getByRole('button', { name: 'Lịch ca của tôi' })).toBeVisible();
    await expect(mainNav(page).getByRole('button', { name: 'Nhân viên' })).toHaveCount(0);
    await expect(errorBanner(page)).toBeHidden();
  });
});
