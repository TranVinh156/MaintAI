import { ADMIN_USER, TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { goTo, loginSupervisor, loginTechnician, mainNav } from '../../support/ui';

/** AC-07 · Phân quyền theo vai trò (docs/thiet-ke-phan-he-quan-ly.md §4): chỉ admin thêm máy và nhân viên. */
test.describe('AC-07 phân quyền theo vai trò', () => {
  test('admin thấy thao tác quản trị máy và nhân viên', async ({ page }) => {
    await given('admin đăng nhập', () => loginSupervisor(page, ADMIN_USER));
    await when('admin mở Máy móc', () => goTo(page, 'Máy móc'));
    await then('có nút Thêm máy', () => expect(page.getByRole('button', { name: 'Thêm máy' })).toBeVisible());
    await when('admin mở Nhân viên', () => goTo(page, 'Nhân viên'));
    await then('có nút Thêm nhân viên', () => expect(page.getByRole('button', { name: 'Thêm nhân viên' })).toBeVisible());
  });

  test('trưởng ca xem được máy và nhân viên nhưng không sửa', async ({ page }) => {
    await given('trưởng ca Khu A đăng nhập', () => loginSupervisor(page));
    await when('trưởng ca mở Máy móc', () => goTo(page, 'Máy móc'));
    await then('danh sách máy hiện nhưng không có nút Thêm máy', async () => {
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Thêm máy' })).toHaveCount(0);
    });
    await when('trưởng ca mở Nhân viên', () => goTo(page, 'Nhân viên'));
    await then('không có nút Thêm nhân viên', () => expect(page.getByRole('button', { name: 'Thêm nhân viên' })).toHaveCount(0));
  });

  test('KTV chỉ có không gian công việc, không có màn quản lý', async ({ page }) => {
    await given('KTV đăng nhập', () => loginTechnician(page, TECH.xuan));
    await then('menu không có Cảnh báo, Phân ca, Nhân viên', async () => {
      for (const label of ['Cảnh báo', 'Phân ca', 'Nhân viên', 'Máy móc']) {
        await expect(mainNav(page).getByRole('button', { name: label, exact: true })).toHaveCount(0);
      }
      await expect(mainNav(page).getByRole('button', { name: 'Danh sách việc', exact: true })).toBeVisible();
    });
  });
});
