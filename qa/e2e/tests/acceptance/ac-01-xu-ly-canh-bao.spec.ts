import { devices } from '@playwright/test';
import { E2E_MARK, TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { alertRow, loginSupervisor, loginTechnician, openAlert, openAlertsPage, openTask, toast } from '../../support/ui';

/**
 * AC-01 · Vòng lõi: cảnh báo → giao theo khu → KTV tiếp nhận → hoàn tất → cảnh báo đóng.
 * Hai vai trò trên hai trình duyệt: trưởng ca dùng máy tính, KTV dùng điện thoại tại xưởng.
 * Theo docs/thiet-ke-phan-he-quan-ly.md (D1) và luồng ở docs/Thiết-kế-kiến-trúc.pdf.
 */
test('AC-01 trưởng ca giao việc theo khu, KTV cùng khu xử lý xong thì cảnh báo đóng', async ({ page, actor, api, supToken, freshAlert }) => {
  const supervisor = page;
  const tech = TECH.binh;
  let workOrderId = '';

  await given(`cảnh báo mới ${freshAlert.id} trên máy ${freshAlert.machineId} và trưởng ca Khu A đang xem danh sách cảnh báo`, async () => {
    await loginSupervisor(supervisor);
    await openAlertsPage(supervisor, freshAlert.id);
    await expect(alertRow(supervisor, freshAlert.id)).toContainText('Chưa tiếp nhận');
  });

  await when('trưởng ca rà checklist gợi ý, thêm yêu cầu bổ sung và giao cho Khu A', async () => {
    await openAlert(supervisor, freshAlert.id);
    await supervisor.getByRole('button', { name: /Xem checklist gợi ý/ }).click();
    await expect(supervisor.getByRole('heading', { name: 'Checklist gợi ý' })).toBeVisible();
    await expect(supervisor.getByRole('checkbox').first()).toBeChecked(); // mặc định chọn mọi mục gợi ý
    await supervisor.getByLabel('Yêu cầu bổ sung').fill(`Chụp ảnh khe tản nhiệt (${E2E_MARK})`);
    if (freshAlert.area !== 'Khu A') {
      await supervisor.getByLabel('Khu xử lý').click();
      await supervisor.getByRole('option', { name: 'Khu A' }).click();
    }
    await supervisor.getByRole('button', { name: 'Xác nhận checklist' }).click();
    const dialog = supervisor.getByRole('dialog');
    await expect(dialog).toContainText('Mọi kỹ thuật viên đủ chứng chỉ của khu tiếp nhận được.');
    await dialog.getByRole('button', { name: 'Giao việc cho Khu A' }).click();
  });

  await then('hệ thống tạo công việc, khoá việc giao lại và cảnh báo chuyển sang chờ tiếp nhận', async () => {
    const created = toast(supervisor, /Đã giao việc CV-\d+ cho Khu A\./);
    await expect(created).toBeVisible();
    workOrderId = (await created.textContent())!.match(/CV-\d+/)![0];
    await expect(supervisor.getByRole('button', { name: `Đã giao ${workOrderId} cho Khu A` })).toBeDisabled();
    expect((await api.alert(supToken, freshAlert.id))?.status).toBe('pending');
  });

  const phone = await actor('ktv', { ...devices['Pixel 7'] });

  await when(`KTV ${tech.name} (Khu A) đăng nhập trên điện thoại, mở việc và bấm Tiếp nhận`, async () => {
    await loginTechnician(phone, tech);
    await openTask(phone, workOrderId);
    await expect(phone.getByText(`Chụp ảnh khe tản nhiệt (${E2E_MARK})`)).toHaveCount(0); // chưa tiếp nhận: chưa hiện checklist
    await phone.getByRole('button', { name: 'Tiếp nhận', exact: true }).click();
  });

  await then('việc chuyển sang Đang xử lý và màn trưởng ca tự cập nhật (SSE)', async () => {
    await expect(toast(phone, 'Đã tiếp nhận công việc.')).toBeVisible();
    await expect(phone.getByRole('button', { name: 'Đã tiếp nhận' })).toBeDisabled();
    await openAlertsPage(supervisor, freshAlert.id);
    await expect(alertRow(supervisor, freshAlert.id)).toContainText('Đang xử lý');
  });

  await when('KTV tích đủ checklist (kể cả yêu cầu bổ sung), ghi kết quả và hoàn tất', async () => {
    await expect(phone.getByText(`Chụp ảnh khe tản nhiệt (${E2E_MARK})`)).toBeVisible();
    for (const box of await phone.getByRole('checkbox').all()) await box.check();
    await phone.getByLabel('Kết quả kiểm tra thực tế').fill(`Vệ sinh quạt, nhiệt độ ổn định (${E2E_MARK})`);
    await phone.getByRole('button', { name: 'Hoàn tất kiểm tra' }).click();
    await phone.getByRole('dialog').getByRole('button', { name: 'Lưu kết quả và đóng cảnh báo' }).click();
  });

  await then('cảnh báo đóng trên mọi màn hình và kết quả được lưu', async () => {
    await expect(toast(phone, 'Đã lưu kết quả và đóng cảnh báo.')).toBeVisible();
    await expect.poll(async () => (await api.alert(supToken, freshAlert.id))?.status).toBe('closed');
    await expect(alertRow(supervisor, freshAlert.id)).toContainText('Đã đóng');
    const wo = (await api.workOrders(supToken)).find(w => w.id === workOrderId);
    expect(wo?.status).toBe('Đã hoàn tất');
  });
});
