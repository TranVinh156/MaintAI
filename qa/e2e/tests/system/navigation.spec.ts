import { TECH } from '../../support/env';
import { expect, test } from '../../support/fixtures';
import { errorBanner, goTo, loginSupervisor, loginTechnician, mainNav } from '../../support/ui';

// Bậc 5 — System smoke: mọi màn hình tải được dữ liệu thật mà không lỗi JS, không 5xx, không banner lỗi.
const SUPERVISOR_PAGES = ['Tổng quan', 'Cảnh báo', 'Công việc', 'Phân ca', 'Máy móc', 'Nhân viên', 'Báo cáo ca', 'Lịch sử cảnh báo'];
const TECHNICIAN_PAGES = ['Danh sách việc', 'Lịch ca của tôi', 'Giám sát thiết bị', 'Lịch sử xử lý'];

async function visitAll(page: import('@playwright/test').Page, labels: string[]) {
  for (const label of labels) {
    await test.step(label, async () => {
      await goTo(page, label);
      await expect(mainNav(page).getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState('networkidle').catch(() => {}); // SSE giữ kết nối mở: networkidle có thể không tới
      await expect(errorBanner(page)).toBeHidden();
    });
  }
}

test('trưởng ca mở được mọi màn hình', async ({ page }) => {
  await loginSupervisor(page);
  await visitAll(page, SUPERVISOR_PAGES);
});

test('kỹ thuật viên mở được mọi màn hình', async ({ page }) => {
  await loginTechnician(page, TECH.tam);
  await visitAll(page, TECHNICIAN_PAGES);
});
