import { TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { loginTechnician, taskCard } from '../../support/ui';

/**
 * AC-03 · Phân vùng theo khu: KTV chỉ thấy việc của khu mình và việc giao đích danh cho mình
 * (docs/thiet-ke-phan-he-quan-ly.md §3). Đổi bộ lọc khu trên giao diện cũng không lộ việc khu khác.
 */
test('AC-03 KTV khu khác không thấy việc giao cho Khu A, kể cả khi đổi bộ lọc khu', async ({ page, api, supToken, freshAlert }) => {
  const outsider = TECH.em; // Khu B
  let workOrderId = '';

  await given(`việc của cảnh báo ${freshAlert.id} đã giao cho Khu A`, async () => {
    workOrderId = (await api.assign(supToken, freshAlert.id, 'Khu A')).id;
  });

  let served: { id: string; area: string; assigneeId: number | null }[] = [];
  await when(`KTV ${outsider.name} (Khu B) mở danh sách việc`, async () => {
    const list = page.waitForResponse(r => new URL(r.url()).pathname === '/api/work-orders' && r.request().method() === 'GET');
    await loginTechnician(page, outsider);
    served = await (await list).json();
  });

  await then('việc Khu A không có trong danh sách của khu B', async () => {
    await expect(page.getByRole('heading', { name: 'Danh sách việc' })).toBeVisible();
    await expect(taskCard(page, workOrderId)).toHaveCount(0);
  });

  await when('KTV đổi bộ lọc sang Khu A', async () => {
    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'Khu A' }).click();
  });

  await then('việc vẫn không hiện, vì API không trả việc của khu khác cho phiên này', async () => {
    await expect(taskCard(page, workOrderId)).toHaveCount(0);
    expect(served.map(w => w.id)).not.toContain(workOrderId);
    // Chỉ việc của Khu B, hoặc việc giao đích danh (cho chính người này).
    const leaked = served.filter(w => w.area !== outsider.area && w.assigneeId === null);
    expect(leaked, 'API trả việc của khu khác cho KTV Khu B').toEqual([]);
  });
});
