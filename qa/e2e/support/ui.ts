import { expect, type Locator, type Page } from '@playwright/test';
import { OTP_CODE, SUP_PASS, SUP_USER, type Tech } from './env';

/**
 * Thao tác UI dùng chung, truy vấn theo vai trò và nhãn người dùng nhìn thấy (như Testing Library ở fe/).
 * Token chỉ nằm trong bộ nhớ của FE, nên mỗi trang phải đăng nhập qua màn hình đăng nhập.
 */

export async function loginSupervisor(page: Page, username = SUP_USER, password = SUP_PASS) {
  await page.goto('/');
  await page.getByLabel('Tên đăng nhập').fill(username);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/truong-ca\/tong-quan$/);
  await expect(mainNav(page)).toBeVisible();
}

/** OTP: nếu số này vừa xin mã (< 30 s, ví dụ khi retry), chờ hết cooldown rồi xin lại. */
export async function loginTechnician(page: Page, tech: Tech) {
  await page.goto('/');
  await page.getByRole('tab', { name: /Kỹ thuật viên/ }).click();
  await page.getByLabel('Số điện thoại').fill(tech.phone);
  const request = page.getByRole('button', { name: 'Nhận mã OTP' });
  await request.click();
  const otp = page.getByLabel('Mã xác thực');
  const cooldown = page.getByRole('alert').filter({ hasText: 'Vui lòng đợi 30 giây' });
  await expect(otp.or(cooldown)).toBeVisible();
  if (await cooldown.isVisible()) {
    await page.waitForTimeout(31_000); // cooldown phía server, không phải chờ UI
    await request.click();
  }
  await otp.fill(OTP_CODE);
  await page.getByRole('button', { name: 'Xác nhận và đăng nhập' }).click();
  await expect(page.getByRole('heading', { name: 'Danh sách việc' })).toBeVisible();
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: /Đăng xuất/ }).click();
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
}

export const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Điều hướng chính' });

export async function goTo(page: Page, label: string | RegExp) {
  const nav = mainNav(page);
  if (!(await nav.isVisible())) await page.getByRole('button', { name: 'Mở điều hướng' }).click(); // màn hình hẹp
  await mainNav(page).getByRole('button', { name: label, exact: typeof label === 'string' }).click();
}

/** Toast của sonner. */
export const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text });

export const errorBanner = (page: Page) => page.getByText('Không thể tải dữ liệu từ máy chủ.');

// ---- Trưởng ca: cảnh báo ----
export function alertRow(page: Page, alertId: string): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('cell', { name: alertId, exact: true }) });
}

export async function openAlertsPage(page: Page, search?: string) {
  await goTo(page, /^Cảnh báo/);
  await expect(page.getByRole('heading', { name: 'Cảnh báo', exact: true })).toBeVisible();
  if (search) await page.getByPlaceholder('Tìm mã máy hoặc cảnh báo').fill(search);
}

export async function openAlert(page: Page, alertId: string) {
  await openAlertsPage(page, alertId);
  await alertRow(page, alertId).getByRole('button', { name: /Xem chi tiết/ }).click();
  await expect(page.getByRole('heading', { name: /Chi tiết cảnh báo/ })).toBeVisible();
}

// ---- Kỹ thuật viên: công việc ----
export function taskCard(page: Page, workOrderId: string): Locator {
  return page.getByRole('listitem').filter({ hasText: `${workOrderId} ·` }).getByRole('button');
}

export async function openTask(page: Page, workOrderId: string) {
  await expect(taskCard(page, workOrderId)).toBeVisible();
  await taskCard(page, workOrderId).click();
  await expect(page.getByText(workOrderId, { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('main').getByRole('button', { name: 'Danh sách việc' })).toBeVisible(); // nút quay lại
}
