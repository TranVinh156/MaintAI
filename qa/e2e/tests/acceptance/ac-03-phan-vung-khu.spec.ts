import { TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { loginTechnician, taskCard } from '../../support/ui';

/**
 * AC-03 · Phân vùng theo khu: KTV chỉ thấy việc của khu mình và việc giao đích danh cho mình
 * (docs/thiet-ke-phan-he-quan-ly.md §3). Giao diện KTV không có bộ lọc khu; phân vùng do API quyết định,
 * nên kiểm cả danh sách hiển thị lẫn dữ liệu API trả về.
 */
test('AC-03 KTV khu khác không thấy việc giao cho Khu A', async ({ page, api, supToken, freshAlert }) => {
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

  await then('việc Khu A không có trong danh sách của khu B, và không có bộ lọc để chuyển sang khu khác', async () => {
    await expect(page.getByRole('heading', { name: 'Danh sách việc' })).toBeVisible();
    await expect(taskCard(page, workOrderId)).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('combobox')).toHaveCount(0);
  });

  await then('API không trả việc của khu khác cho phiên này', async () => {
    expect(served.map(w => w.id)).not.toContain(workOrderId);
    // Chỉ việc của Khu B, hoặc việc giao đích danh (cho chính người này).
    const leaked = served.filter(w => w.area !== outsider.area && w.assigneeId === null);
    expect(leaked, 'API trả việc của khu khác cho KTV Khu B').toEqual([]);
  });
});
