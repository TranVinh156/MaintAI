import { TECH } from '../../support/env';
import { expect, given, test, then, when } from '../../support/fixtures';
import { loginTechnician, openTask, toast } from '../../support/ui';

/**
 * AC-06 · Luồng AI: cảnh báo → Outbox → Worker & RAG → LLM → Guard → hướng dẫn bảo trì cho KTV.
 * Guard luôn chèn nguyên văn quy định an toàn (LOTO, PPE) lên đầu, không để LLM tự viết.
 * Stack E2E chạy LLM_PROVIDER=offline (qa/e2e/docker-compose.e2e.yml) nên nội dung tất định.
 */
test.use({ alertArea: 'Khu D' });

test('AC-06 KTV xem hướng dẫn bảo trì do AI soạn, có quy định an toàn, và gửi phản hồi', async ({ page, api, supToken, freshAlert }) => {
  const tech = TECH.vu;
  let workOrderId = '';

  await given(`cảnh báo ${freshAlert.id} đã giao cho Khu D và worker đã soạn xong hướng dẫn`, async () => {
    workOrderId = (await api.assign(supToken, freshAlert.id, 'Khu D')).id;
    const brief = await api.waitForBrief(supToken, workOrderId);
    // READY = nội dung do LLM soạn và qua Guard. FALLBACK (checklist chuẩn) nghĩa là luồng AI không chạy: Copilot tắt, LLM lỗi…
    expect(brief.status, `brief ở trạng thái ${brief.status} (${brief.error ?? 'không có lỗi'}), không phải nội dung AI`).toBe('READY');
    expect(brief.recommendations!.some(r => r.kind === 'SAFETY')).toBeTruthy();
    expect(brief.recommendations!.some(r => r.kind === 'STEP' && r.referenceId !== ''), 'bước do AI soạn phải có trích dẫn').toBeTruthy();
    // Đánh dấu nguồn gốc: khối an toàn là nguyên văn sổ tay, bước READY do LLM sinh.
    expect(brief.recommendations!.filter(r => r.kind === 'SAFETY').every(r => r.origin === 'HANDBOOK')).toBeTruthy();
    expect(brief.recommendations!.filter(r => r.kind === 'STEP').every(r => r.origin === 'LLM')).toBeTruthy();
  });

  await when(`KTV ${tech.name} tiếp nhận việc và mở tab Hướng dẫn bảo trì`, async () => {
    await loginTechnician(page, tech);
    await openTask(page, workOrderId);
    await page.getByRole('button', { name: 'Tiếp nhận', exact: true }).click();
    await expect(toast(page, 'Đã tiếp nhận công việc.')).toBeVisible();
    await page.getByRole('tab', { name: /Hướng dẫn bảo trì/ }).click();
  });

  await then('hướng dẫn hiển thị, bước an toàn đứng đầu và lấy nguyên văn từ quy định', async () => {
    const items = page.getByRole('heading', { level: 3 });
    await expect(items.first()).toBeVisible();
    await expect(items.first()).toHaveText(/^An toàn · /);
    await expect(page.getByRole('heading', { name: /An toàn · .*LOTO/ })).toBeVisible();
  });

  await then('đoạn do AI soạn được gắn nhãn, khác với nguyên văn sổ tay', async () => {
    const card = (heading: RegExp) => page.locator('[data-origin]').filter({ has: page.getByRole('heading', { level: 3, name: heading }) });
    await expect(card(/An toàn · .*LOTO/).getByText('Nguyên văn sổ tay', { exact: true })).toBeVisible();
    await expect(card(/An toàn · .*LOTO/).getByText('AI soạn', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-origin="LLM"]').first().getByText('AI soạn', { exact: true })).toBeVisible();
  });

  await when('KTV đánh giá khuyến nghị đầu tiên là Phù hợp và gửi phản hồi', async () => {
    const first = await page.getByRole('heading', { level: 3 }).first().textContent();
    await page.getByRole('radiogroup', { name: `Mức độ phù hợp của ${first}` }).getByRole('radio', { name: 'Phù hợp', exact: true }).click();
    await page.getByRole('button', { name: 'Ghi nhận phản hồi' }).click();
  });

  await then('phản hồi được ghi nhận để cải thiện hướng dẫn', async () => {
    await expect(toast(page, 'Đã ghi nhận phản hồi về hướng dẫn bảo trì.')).toBeVisible();
    await expect(page.getByText('Đã ghi nhận phản hồi', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ghi nhận phản hồi' })).toHaveCount(0); // đã gửi thì khoá, không gửi lặp
  });
});
