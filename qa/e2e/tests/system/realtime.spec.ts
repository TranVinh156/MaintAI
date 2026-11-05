import { TECH } from '../../support/env';
import { expect, test } from '../../support/fixtures';
import { alertRow, loginSupervisor, loginTechnician, openAlertsPage, taskCard } from '../../support/ui';

// Bậc 5 — System: sensor → nginx → hot path → DB → SSE → trình duyệt, không tải lại trang.
test.describe('cập nhật thời gian thực qua SSE', () => {
  test('bản ghi bất thường từ thiết bị hiện thành cảnh báo trên màn trưởng ca', async ({ page, api, supToken }) => {
    await loginSupervisor(page);
    await openAlertsPage(page);
    const machine = await api.freeMachine(supToken, 'Khu C');
    let alertId = '';
    try {
      const res = await api.ingest(machine.id); // như sensor simulator: X-API-Key qua nginx
      expect(res.status()).toBeLessThan(300);
      await expect.poll(async () => {
        alertId = (await api.alerts(supToken)).find(a => a.machineId === machine.id && !['closed', 'false-alarm'].includes(a.status))?.id ?? '';
        return alertId;
      }).not.toBe('');
      const row = alertRow(page, alertId);
      await expect(row).toBeVisible();
      await expect(row).toContainText(machine.id);
      await expect(row).toContainText('Chưa tiếp nhận');
    } finally {
      if (alertId) await api.closeAlert(alertId);
    }
  });

  test('việc trưởng ca vừa giao hiện ngay trong danh sách của KTV cùng khu', async ({ page, api, supToken }) => {
    await loginTechnician(page, TECH.uyen);
    const alert = await api.raiseAlert(supToken, 'Khu C');
    try {
      const wo = await api.assign(supToken, alert.id, 'Khu C');
      await expect(taskCard(page, wo.id)).toBeVisible();
      await expect(taskCard(page, wo.id)).toContainText('Chờ tiếp nhận');
    } finally {
      await api.closeAlert(alert.id);
    }
  });
});
