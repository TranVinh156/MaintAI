import { E2E_MARK, TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { loginTechnician, openTask, toast } from '../../support/ui';

/**
 * AC-02 · KTV kiểm tra thực tế và kết luận cảnh báo sai. Nhãn này là phản hồi cho model (ADR-13),
 * nên hệ thống bắt buộc ghi lý do và không cho hoàn tất khi thiếu kết quả.
 */
test('AC-02 KTV đánh dấu cảnh báo sai kèm lý do, không hoàn tất được khi chưa ghi kết quả', async ({ page, api, supToken, freshAlert }) => {
  const tech = TECH.chau;
  let workOrderId = '';

  await given(`trưởng ca đã giao cảnh báo ${freshAlert.id} cho Khu A`, async () => {
    workOrderId = (await api.assign(supToken, freshAlert.id, 'Khu A')).id;
  });

  await when(`KTV ${tech.name} tiếp nhận việc và bấm Hoàn tất khi chưa ghi kết quả`, async () => {
    await loginTechnician(page, tech);
    await openTask(page, workOrderId);
    await page.getByRole('button', { name: 'Tiếp nhận', exact: true }).click();
    await expect(toast(page, 'Đã tiếp nhận công việc.')).toBeVisible();
    await page.getByRole('button', { name: 'Hoàn tất kiểm tra' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Lưu kết quả và đóng cảnh báo' }).click();
  });

  await then('hệ thống từ chối và nhắc nhập kết quả; cảnh báo vẫn đang xử lý', async () => {
    await expect(toast(page, 'Nhập kết quả kiểm tra trước khi hoàn tất.')).toBeVisible();
    expect((await api.alert(supToken, freshAlert.id))?.status).toBe('acknowledged');
    await page.keyboard.press('Escape');
  });

  await when('KTV đánh dấu cảnh báo sai mà bỏ trống lý do', async () => {
    await page.getByRole('button', { name: 'Đánh dấu cảnh báo sai' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận cảnh báo sai' }).click();
  });

  await then('hệ thống yêu cầu lý do', async () => {
    await expect(toast(page, 'Nhập lý do đánh dấu cảnh báo sai.')).toBeVisible();
  });

  await when('KTV ghi lý do và xác nhận', async () => {
    await page.getByLabel('Lý do cảnh báo sai').fill(`Đo lại nhiệt độ bằng súng hồng ngoại, bình thường (${E2E_MARK})`);
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận cảnh báo sai' }).click();
  });

  await then('cảnh báo được ghi nhận là cảnh báo sai, kèm lý do trong công việc', async () => {
    await expect(toast(page, 'Đã ghi nhận cảnh báo sai.')).toBeVisible();
    await expect.poll(async () => (await api.alert(supToken, freshAlert.id))?.status).toBe('false-alarm');
    const wo = (await api.workOrders(supToken)).find(w => w.id === workOrderId);
    expect(wo?.status).toBe('Cảnh báo sai');
  });
});
