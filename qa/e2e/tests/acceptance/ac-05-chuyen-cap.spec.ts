import { E2E_MARK } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { alertRow, loginSupervisor, openAlert, openAlertsPage, toast } from '../../support/ui';

/** AC-05 · Trưởng ca chuyển cấp một cảnh báo chưa xử lý được cho cấp quản lý tiếp theo. */
test('AC-05 trưởng ca chuyển cấp cảnh báo kèm ghi chú bàn giao', async ({ page, api, supToken, freshAlert }) => {
  await given(`cảnh báo mới ${freshAlert.id}`, async () => {
    await loginSupervisor(page);
    await openAlert(page, freshAlert.id);
  });

  await when('trưởng ca chuyển cấp với ghi chú', async () => {
    await page.getByRole('button', { name: 'Chuyển cấp cảnh báo' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(freshAlert.id);
    await dialog.getByLabel('Ghi chú bàn giao').fill(`Thiếu người có chứng chỉ an toàn điện (${E2E_MARK})`);
    await dialog.getByRole('button', { name: 'Xác nhận chuyển cấp' }).click();
  });

  await then('cảnh báo ở trạng thái Đã chuyển cấp trên màn hình và trong hệ thống', async () => {
    await expect(toast(page, 'Đã chuyển cấp. Cảnh báo đang chờ tiếp nhận.')).toBeVisible();
    await expect.poll(async () => (await api.alert(supToken, freshAlert.id))?.status).toBe('escalated');
    await openAlertsPage(page, freshAlert.id);
    await expect(alertRow(page, freshAlert.id)).toContainText('Đã chuyển cấp');
  });
});
