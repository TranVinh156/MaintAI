import { TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { loginSupervisor, loginTechnician, openAlert, openTask, taskCard, toast } from '../../support/ui';

/**
 * AC-04 · Giao đích danh (D1): chỉ người được chỉ định tiếp nhận được; KTV khác cùng khu thấy việc nhưng bị khoá.
 * Chạy ở Khu B để không tranh số điện thoại OTP với AC-01/AC-02 (Khu A).
 */
test.use({ alertArea: 'Khu B' });

test('AC-04 trưởng ca giao đích danh: người khác cùng khu không tiếp nhận được, người được chỉ định thì được', async ({ page, actor, api, supToken, freshAlert }) => {
  const named = TECH.phuc;
  const colleague = TECH.quang;
  let workOrderId = '';

  await given(`cảnh báo mới ${freshAlert.id} và trưởng ca đang xem checklist gợi ý`, async () => {
    await loginSupervisor(page);
    await openAlert(page, freshAlert.id);
    await page.getByRole('button', { name: /Xem checklist gợi ý/ }).click();
    if (freshAlert.area !== 'Khu B') {
      await page.getByLabel('Khu xử lý').click();
      await page.getByRole('option', { name: 'Khu B' }).click();
    }
  });

  await when(`trưởng ca chọn Giao đích danh cho ${named.name} và xác nhận`, async () => {
    await page.getByRole('radio', { name: 'Giao đích danh' }).click();
    const candidates = page.getByRole('list', { name: 'Kỹ thuật viên' });
    await candidates.getByRole('button', { name: new RegExp(named.name) }).click();
    await expect(candidates.getByRole('button', { name: new RegExp(named.name) })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Xác nhận checklist' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Chỉ người này tiếp nhận được.');
    await dialog.getByRole('button', { name: `Giao việc cho ${named.name}` }).click();
    const created = toast(page, new RegExp(`Đã giao việc CV-\\d+ cho ${named.name}\\.`));
    await expect(created).toBeVisible();
    workOrderId = (await created.textContent())!.match(/CV-\d+/)![0];
  });

  const other = await actor('ktv-cung-khu');
  await then(`${colleague.name} (cùng khu) thấy việc nhưng nút tiếp nhận bị khoá`, async () => {
    await loginTechnician(other, colleague);
    await expect(taskCard(other, workOrderId)).toContainText(`Giao cho ${named.name}`);
    await openTask(other, workOrderId);
    await expect(other.getByRole('button', { name: `Đã giao cho ${named.name}` })).toBeDisabled();
  });

  const mine = await actor('ktv-duoc-giao');
  await when(`${named.name} mở việc`, async () => {
    await loginTechnician(mine, named);
    await expect(taskCard(mine, workOrderId)).toContainText('Giao cho bạn');
    await mine.getByRole('tab', { name: /Của tôi/ }).click();
    await openTask(mine, workOrderId);
    await mine.getByRole('button', { name: 'Tiếp nhận', exact: true }).click();
  });

  await then('người được chỉ định tiếp nhận thành công', async () => {
    await expect(toast(mine, 'Đã tiếp nhận công việc.')).toBeVisible();
    await expect.poll(async () => (await api.alert(supToken, freshAlert.id))?.status).toBe('acknowledged');
    const wo = (await api.workOrders(supToken)).find(w => w.id === workOrderId);
    expect(wo?.assignee).toBe(named.name);
  });
});
