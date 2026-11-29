import fs from 'node:fs';
import path from 'node:path';
import { devices, expect, test, type Page } from '@playwright/test';
import { MaintaiApi, type ApiAlert } from '../support/api';
import { BASE_URL, OTP_CODE, SUP_PASS, SUP_USER, TECH, type Tech } from '../support/env';
import { alertRow, mainNav, taskCard, toast } from '../support/ui';
import { Director } from './director';

/**
 * Video demo MaintAI: một vòng nghiệp vụ trọn vẹn trên stack thật (nginx + api + worker + LLM), hai vai trò song song.
 * Kịch bản, lời dẫn và cách chạy: demo/KICH-BAN-DEMO.md.
 *
 *   npm run demo            # có cửa sổ: trình chiếu trực tiếp hoặc quay màn hình bằng OBS
 *   npm run demo:video      # không cửa sổ, chỉ xuất video vào demo-output/
 *
 * Biến môi trường: DEMO_SPEED, DEMO_TECH, DEMO_SNAPSHOTS, DEMO_VIDEO, DEMO_DESKTOP, DEMO_PHONE_X, DEMO_BRIEF_TIMEOUT_S, DEMO_END_HOLD_S.
 */

const TECH_KEY = (process.env.DEMO_TECH ?? 'binh') as keyof typeof TECH;
const tech: Tech = TECH[TECH_KEY] ?? TECH.binh;
const AREA = tech.area;
const BRIEF_TIMEOUT_MS = Number(process.env.DEMO_BRIEF_TIMEOUT_S ?? 300) * 1000;
const END_HOLD_MS = Number(process.env.DEMO_END_HOLD_S ?? 6) * 1000;
/** Bộ mã hoá video cần kích thước chẵn. */
const even = (n: number) => Math.floor(n / 2) * 2;

// Playwright ghi video đúng bằng khung nhìn CSS (không phóng theo deviceScaleFactor): khung video lớn hơn khung nhìn
// thì phần thừa bị tô xám. Vì vậy kích thước video = khung nhìn, và khung nhìn luôn chẵn.
const [DESK_W, DESK_H] = (process.env.DEMO_DESKTOP ?? '1440x810').split('x').map(n => even(Number(n)));
const DESK_DPR = 1920 / DESK_W; // chỉ ảnh chụp (DEMO_SNAPSHOTS) hưởng: luôn rộng 1920 px, nét khi làm slide
const TILE_ZOOM = 2;
const PHONE = devices['Pixel 7'];
const PHONE_VIEW = { width: even(PHONE.viewport.width), height: even(PHONE.viewport.height) }; // 412×838
/** Giờ máy, ví dụ 2026-11-06_14-45-20. */
const stamp = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};

/** Thẻ (Card) theo tiêu đề. */
const card = (page: Page, title: string | RegExp) =>
  page.locator('[data-slot="card"]').filter({ has: page.locator('[data-slot="card-title"]', { hasText: title }) }).first();

/** Ô máy trên sơ đồ mặt bằng; aria-label bắt đầu bằng mã máy. */
const machineTile = (page: Page, machineId: string) =>
  page.getByRole('button', { name: new RegExp(`^${machineId},`) });

/**
 * Máy để "gây" sự cố: đang chạy xanh (để người xem thấy ô chuyển đỏ) và chưa có cảnh báo mở.
 * Máy vừa dùng ở lần chạy trước vẫn đỏ tới bản ghi bình thường kế tiếp, nên bỏ qua.
 */
async function pickMachine(api: MaintaiApi, token: string, area: string) {
  const busy = new Set((await api.alerts(token)).filter(a => !['closed', 'false-alarm'].includes(a.status)).map(a => a.machineId));
  const green = (await api.machines(token)).filter(m => m.area === area && m.status === 'active' && !busy.has(m.id));
  return green.at(-1) ?? api.freeMachine(token, area);
}

/**
 * Đặt vị trí cửa sổ khi chạy có giao diện: trưởng ca bên trái, điện thoại bên phải.
 * Playwright đã tự đặt kích thước cửa sổ vừa khung nhìn (Chrome không cho hẹp hơn khoảng 516 px: điện thoại có dải xám bên phải).
 */
async function placeWindow(page: Page, bounds: { left: number; top: number }) {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds });
    await cdp.detach();
  } catch (e) {
    console.warn('[demo] không đặt được vị trí cửa sổ:', e instanceof Error ? e.message : e);
  }
}

test('Demo MaintAI: cảnh báo → giao việc → hướng dẫn AI → hoàn tất', async ({ browser, headless }, testInfo) => {
  test.setTimeout(40 * 60_000);

  const out = path.join(path.dirname(testInfo.config.configFile ?? process.cwd()), 'demo-output', stamp());
  const snapshots = process.env.DEMO_SNAPSHOTS === '1' ? path.join(out, 'anh') : undefined;
  fs.mkdirSync(snapshots ?? out, { recursive: true });
  const video = process.env.DEMO_VIDEO !== '0';
  const raw = path.join(out, '.raw');

  const api = await MaintaiApi.open();
  const supToken = await api.supervisorToken();

  const desk = await Director.open(browser, {
    baseURL: BASE_URL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: DESK_W, height: DESK_H }, deviceScaleFactor: DESK_DPR,
    recordVideo: video ? { dir: raw, size: { width: DESK_W, height: DESK_H } } : undefined,
  }, { role: 'Trưởng ca · máy tính', zoom: 1.8, snapshots, name: 'truong-ca' });

  const phone = await Director.open(browser, {
    // isMobile: false. Ở chế độ mobile, Chrome nới khung nhìn bố cục theo phần <body> phóng to khi zoom, làm lớp phủ
    // (phụ đề, nhãn) bị dời. FE chỉ responsive theo bề rộng nên giao diện vẫn y như trên điện thoại.
    ...PHONE, isMobile: false, viewport: PHONE_VIEW, baseURL: BASE_URL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh',
    recordVideo: video ? { dir: raw, size: PHONE_VIEW } : undefined,
  }, { role: `KTV ${tech.name} · điện thoại`, zoom: 1.35, touch: true, snapshots, name: 'ktv' });

  for (const d of [desk, phone]) await d.context.tracing.start({ screenshots: true, snapshots: true });
  if (!headless) {
    await placeWindow(desk.page, { left: 0, top: 0 });
    await placeWindow(phone.page, { left: Number(process.env.DEMO_PHONE_X ?? DESK_W + 24), top: 0 });
  }

  const S = desk.page; // trưởng ca
  const P = phone.page; // kỹ thuật viên
  let alert: ApiAlert | undefined;
  let machineId = '';
  let workOrderId = '';
  let failed = false;

  // Mốc thời gian tính từ lúc bắt đầu ghi hình: dùng để canh lời thuyết minh với video.
  const t0 = Date.now();
  const clock = () => { const s = Math.round((Date.now() - t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const scene = (title: string, body: () => Promise<void>) => test.step(title, async () => {
    console.log(`[demo] ${clock()}  ${title}`);
    await body();
  });

  try {
    await scene('Cảnh 0 · Mở đầu', async () => {
      await Promise.all([S.goto('/'), P.goto('/')]);
      await Promise.all([
        desk.card('MaintAI', 'Giám sát máy CNC theo thời gian thực, cảnh báo sớm bằng AI\nvà hướng dẫn bảo trì có kiểm chứng cho kỹ thuật viên.', 0),
        phone.card('MaintAI', 'Ứng dụng của kỹ thuật viên tại xưởng', 0),
      ]);
      await desk.wait(4500);
      await Promise.all([desk.hideCard(), phone.hideCard()]);
    });

    await scene('Cảnh 1 · Trưởng ca đăng nhập', async () => {
      await desk.caption('Cảnh 1 · Trưởng ca', `Trưởng ca ${AREA} đăng nhập. Mỗi vai trò có không gian làm việc riêng: trưởng ca theo dõi toàn xưởng và giao việc.`);
      await desk.type(S.getByLabel('Tên đăng nhập'), SUP_USER);
      await desk.type(S.getByLabel('Mật khẩu'), SUP_PASS);
      await desk.click(S.getByRole('button', { name: 'Đăng nhập' }));
      await expect(S).toHaveURL(/\/truong-ca\/tong-quan$/);
    });

    await scene('Cảnh 2 · Tổng quan nhà máy', async () => {
      await desk.caption('Cảnh 2 · Tổng quan', 'Một màn hình cho cả xưởng: sơ đồ mặt bằng, tình trạng máy, người đang trực và cảnh báo mới nhất.');
      await desk.spotlight(card(S, 'Sơ đồ thiết bị'), 'Sơ đồ mặt bằng: mỗi ô là một máy, màu theo trạng thái', { zoom: false });
      await desk.spotlight(card(S, 'Tình trạng máy'), 'Đếm máy theo trạng thái');
      await desk.spotlight(card(S, 'Ca hiện tại'), 'Ai đang trực ở từng khu, việc còn mở');
      await desk.spotlight(card(S, 'Cảnh báo cần chú ý'), 'Cảnh báo mới nhất ở trên cùng');
      await desk.caption('Cảnh 2 · Tổng quan', `Lọc ${AREA} để xem mặt bằng chi tiết của khu mình phụ trách.`);
      // Dropdown Radix định vị theo toạ độ màn hình: không zoom khi mở.
      await desk.click(S.getByRole('combobox', { name: 'Chọn khu' }), { zoom: false, note: 'Chọn khu' });
      await desk.click(S.getByRole('option', { name: AREA, exact: true }), { zoom: false });
      await expect(card(S, new RegExp(`Mặt bằng ${AREA}`))).toBeVisible();
    });

    await scene('Cảnh 3 · KTV đăng nhập trên điện thoại', async () => {
      await desk.caption(null, null);
      await phone.caption('Cảnh 3 · Kỹ thuật viên', `${tech.name} (${AREA}) đăng nhập bằng số điện thoại và mã OTP.`);
      await phone.click(P.getByRole('tab', { name: /Kỹ thuật viên/ }));
      await phone.type(P.getByLabel('Số điện thoại'), tech.phone);
      await phone.click(P.getByRole('button', { name: 'Nhận mã OTP' }));
      const otp = P.getByLabel('Mã xác thực');
      const cooldown = P.getByRole('alert').filter({ hasText: 'Vui lòng đợi 30 giây' });
      await expect(otp.or(cooldown)).toBeVisible();
      if (await cooldown.isVisible()) {
        await phone.caption('Cảnh 3 · Kỹ thuật viên', 'Số này vừa xin mã: hệ thống chặn xin lại trong 30 giây để chống dò OTP. Chờ một chút…');
        await P.waitForTimeout(31_000);
        await phone.click(P.getByRole('button', { name: 'Nhận mã OTP' }));
      }
      await phone.type(otp, OTP_CODE);
      await phone.click(P.getByRole('button', { name: 'Xác nhận và đăng nhập' }));
      await expect(P.getByRole('heading', { name: 'Danh sách việc' })).toBeVisible();
      await phone.caption('Cảnh 3 · Kỹ thuật viên', `Danh sách việc của ${AREA} và việc giao đích danh, tự cập nhật theo thời gian thực.`);
      await phone.wait(2500);
    });

    await scene('Cảnh 4 · Thiết bị phát hiện bất thường', async () => {
      await phone.caption(null, null);
      machineId = (await pickMachine(api, supToken, AREA)).id;
      const tile = machineTile(S, machineId);
      await desk.caption('Cảnh 4 · Phát hiện bất thường', `Máy ${machineId} đang chạy. Cảm biến gửi bản ghi định kỳ qua API ingest, mô hình AI chấm rủi ro từng bản ghi.`);
      await desk.spotlight(tile, `${machineId} · đang hoạt động`, { zoom: TILE_ZOOM, keepZoom: true, hold: 2200 });
      await desk.caption('Cảnh 4 · Phát hiện bất thường', 'Bản ghi mới: nhiệt độ quá trình 309 K, chỉ cao hơn môi trường 7 K, tốc độ 1.300 vòng/phút → nguy cơ hỏng tản nhiệt (HDF).');
      const res = await api.ingest(machineId); // như sensor simulator: X-API-Key qua nginx
      expect(res.status(), `ingest ${machineId}`).toBeLessThan(300);
      await expect(tile).toHaveAccessibleName(/Bất thường$/, { timeout: 20_000 });
      await expect.poll(async () => {
        alert = (await api.alerts(supToken)).find(a => a.machineId === machineId && !['closed', 'false-alarm'].includes(a.status));
        return alert?.id;
      }, { message: `bản ghi HDF trên ${machineId} không sinh cảnh báo`, timeout: 20_000 }).toBeTruthy();
      await desk.spotlight(tile, 'Ô máy chuyển đỏ ngay, không cần tải lại trang', { zoom: TILE_ZOOM, hold: 3200 });
    });

    await scene('Cảnh 5 · Vì sao máy bị cảnh báo', async () => {
      await desk.caption('Cảnh 5 · Vì sao máy bị cảnh báo?', 'Bấm vào ô máy: xem dự đoán của mô hình và thông số cảm biến vừa nhận.');
      await desk.click(machineTile(S, machineId), { zoom: TILE_ZOOM });
      await expect(S.getByRole('heading', { level: 1, name: new RegExp(machineId) })).toBeVisible();
      await desk.spotlight(card(S, 'Kết quả dự đoán'), 'Điểm rủi ro và loại hỏng mô hình gợi ý');
      await desk.spotlight(card(S, 'Thông số cảm biến'), 'Bản ghi vừa nhận: nhiệt độ, tốc độ quay, mô-men, độ mòn dao');
      await desk.click(S.getByRole('button', { name: /Mở cảnh báo/ }));
      await expect(S.getByRole('heading', { name: /Chi tiết cảnh báo/ })).toBeVisible();
      if (!(await S.getByText(alert!.id).first().isVisible())) {
        // Máy có cảnh báo cũ đứng trước trong danh sách: mở đúng cảnh báo vừa phát sinh qua trang Cảnh báo.
        await desk.click(mainNav(S).getByRole('button', { name: /^Cảnh báo/ }), { zoom: false });
        await desk.type(S.getByPlaceholder('Tìm mã máy hoặc cảnh báo'), alert!.id);
        await desk.click(alertRow(S, alert!.id).getByRole('button', { name: /Xem chi tiết/ }));
      }
      await desk.caption('Cảnh 5 · Vì sao máy bị cảnh báo?', `Cảnh báo ${alert!.id}: dự đoán, điểm rủi ro và yếu tố ảnh hưởng, đủ để trưởng ca quyết định nhanh.`);
      await desk.spotlight(S.getByText('Điểm rủi ro', { exact: true }).locator('..'), 'Điểm rủi ro', { keepZoom: true, hold: 2000 });
      await desk.spotlight(S.locator('h3:has-text("Yếu tố ảnh hưởng") + ul'), 'Yếu tố ảnh hưởng: vì sao mô hình cảnh báo');
    });

    await scene('Cảnh 6 · Checklist gợi ý và giao việc', async () => {
      await desk.caption('Cảnh 6 · Giao việc', 'Hệ thống gợi ý checklist theo loại hỏng. Trưởng ca rà soát, thêm yêu cầu riêng rồi giao cho khu.');
      await desk.click(S.getByRole('button', { name: /Xem checklist gợi ý/ }));
      await expect(S.getByRole('heading', { name: 'Checklist gợi ý' })).toBeVisible();
      await desk.spotlight(card(S, 'Checklist kiểm tra'), 'Checklist chuẩn cho lỗi tản nhiệt, mặc định chọn hết');
      await desk.type(S.getByLabel('Yêu cầu bổ sung'), 'Chụp ảnh khe tản nhiệt và quạt làm mát trước khi vệ sinh.');
      await desk.click(S.getByRole('radio', { name: 'Khẩn', exact: true }), { note: 'Mức ưu tiên: Khẩn' });
      await desk.spotlight(S.getByLabel('Cách giao việc'), 'Giao cả khu hoặc đích danh; thiếu chứng chỉ an toàn thì bị chặn');
      await desk.click(S.getByRole('button', { name: 'Xác nhận checklist' }));
      const dialog = S.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await desk.spotlight(dialog, 'Xác nhận lần cuối trước khi giao', { zoom: false, hold: 2200 });
      await desk.click(dialog.getByRole('button', { name: `Giao việc cho ${AREA}` }));
      const created = toast(S, /Đã giao việc CV-\d+ cho/);
      await expect(created).toBeVisible();
      workOrderId = (await created.textContent())!.match(/CV-\d+/)![0];
      await desk.spotlight(created, `Đã tạo công việc ${workOrderId}`, { zoom: false, hold: 1800 });
    });

    await scene('Cảnh 7 · KTV nhận việc trên điện thoại', async () => {
      await desk.caption(null, null);
      const task = taskCard(P, workOrderId);
      await expect(task).toBeVisible();
      await phone.caption('Cảnh 7 · Kỹ thuật viên', `Việc ${workOrderId} hiện ngay trên điện thoại của KTV ${AREA}, không cần tải lại.`);
      await phone.spotlight(task, 'Việc mới · Khẩn · Chờ tiếp nhận');
      await phone.click(task);
      await phone.spotlight(card(P, 'Thông tin công việc'), 'Phải bấm Tiếp nhận mới thấy checklist; hệ thống kiểm tra chứng chỉ an toàn');
      await phone.click(P.getByRole('button', { name: 'Tiếp nhận', exact: true }));
      await expect(toast(P, 'Đã tiếp nhận công việc.')).toBeVisible();
      await expect(P.getByRole('button', { name: 'Đã tiếp nhận' })).toBeDisabled();
    });

    await scene('Cảnh 8 · Trưởng ca theo dõi tiến độ', async () => {
      await phone.caption(null, null);
      await desk.caption('Cảnh 8 · Theo dõi', 'Màn hình trưởng ca tự cập nhật: cảnh báo chuyển sang "Đang xử lý" ngay khi KTV tiếp nhận.');
      await desk.click(mainNav(S).getByRole('button', { name: /^Cảnh báo/ }), { zoom: false });
      await desk.type(S.getByPlaceholder('Tìm mã máy hoặc cảnh báo'), alert!.id);
      const row = alertRow(S, alert!.id);
      await expect(row).toContainText('Đang xử lý');
      await desk.spotlight(row, 'Đang xử lý', { zoom: 1.5 });
    });

    await scene('Cảnh 9 · Hướng dẫn bảo trì do AI soạn', async () => {
      await desk.caption(null, null);
      await phone.caption('Cảnh 9 · Trợ lý AI', 'Worker tìm đoạn sổ tay liên quan (RAG), LLM soạn các bước, Guard kiểm tra trước khi gửi KTV.');
      const ready = async () => {
        const b = await api.maintenanceBrief(supToken, workOrderId);
        return Boolean(b?.recommendations?.length) && !['PENDING', 'GENERATING'].includes(b?.status ?? 'PENDING');
      };
      if (!(await ready())) {
        await phone.caption('Cảnh 9 · Trợ lý AI', 'AI đang soạn hướng dẫn cho máy này…');
        await api.waitForBrief(supToken, workOrderId, BRIEF_TIMEOUT_MS).catch(e => console.warn('[demo]', e instanceof Error ? e.message : e));
        await phone.caption('Cảnh 9 · Trợ lý AI', 'Worker tìm đoạn sổ tay liên quan (RAG), LLM soạn các bước, Guard kiểm tra trước khi gửi KTV.');
      }
      await phone.click(P.getByRole('tab', { name: /Hướng dẫn bảo trì/ }));
      await expect(P.getByRole('heading', { level: 3 }).first()).toBeVisible({ timeout: 30_000 });

      const safety = P.locator('[data-origin]').filter({ has: P.getByRole('heading', { level: 3, name: /^An toàn · / }) }).first();
      if (await safety.count()) await phone.spotlight(safety, 'Quy định an toàn (LOTO, PPE) luôn đứng đầu, chép nguyên văn sổ tay', { hold: 3200 });

      const ai = P.locator('[data-origin="LLM"]').first();
      if (await ai.count()) {
        await phone.spotlight(ai, 'Bước do AI soạn: gắn nhãn "AI soạn", có trích dẫn mục sổ tay', { hold: 3200 });
        const source = ai.getByRole('button', { name: /^Mở sổ tay, mục/ });
        if (await source.count()) {
          await phone.click(source, { note: 'Đối chiếu nguyên văn' });
          const dialog = P.getByRole('dialog');
          await expect(dialog).toBeVisible();
          await phone.spotlight(dialog.locator('section').first(), 'Đoạn trích gốc trong sổ tay bảo trì', { zoom: false, hold: 3000 });
          await phone.click(dialog.getByRole('button', { name: 'Đóng', exact: true }).last());
        }
      } else {
        await phone.caption('Cảnh 9 · Trợ lý AI', 'LLM chưa sẵn sàng nên hệ thống tự dùng checklist chuẩn: KTV vẫn có hướng dẫn an toàn (fallback).');
        await phone.wait(3500);
      }

      await phone.caption('Cảnh 9 · Trợ lý AI', 'KTV đánh giá từng khuyến nghị. Phản hồi được lưu để cải thiện hướng dẫn về sau.');
      const rating = P.getByLabel(/^Mức độ phù hợp của/).first();
      await phone.click(rating.getByRole('radio', { name: 'Phù hợp', exact: true }), { note: 'Phù hợp' });
      await phone.click(P.getByRole('button', { name: 'Ghi nhận phản hồi' }));
      await expect(toast(P, 'Đã ghi nhận phản hồi về hướng dẫn bảo trì.')).toBeVisible();
    });

    await scene('Cảnh 10 · KTV hoàn tất kiểm tra', async () => {
      await phone.caption('Cảnh 10 · Hoàn tất', 'KTV tích từng mục đã kiểm tra, kể cả yêu cầu bổ sung của trưởng ca, rồi ghi kết quả thực tế.');
      await phone.click(P.getByRole('tab', { name: 'Checklist', exact: true }));
      for (const box of await P.getByRole('checkbox').all()) await phone.check(box);
      await phone.type(P.getByLabel('Kết quả kiểm tra thực tế'), 'Vệ sinh quạt và khe tản nhiệt; nhiệt độ quá trình về 308 K, máy chạy ổn định.');
      await phone.click(P.getByRole('button', { name: 'Hoàn tất kiểm tra' }));
      await phone.click(P.getByRole('dialog').getByRole('button', { name: 'Lưu kết quả và đóng cảnh báo' }));
      await expect(toast(P, 'Đã lưu kết quả và đóng cảnh báo.')).toBeVisible();
    });

    await scene('Cảnh 11 · Khép vòng', async () => {
      await phone.caption(null, null);
      await desk.caption('Cảnh 11 · Khép vòng', 'Cảnh báo tự đóng trên mọi màn hình. Kết quả, checklist và phản hồi được lưu vào lịch sử của máy.');
      const row = alertRow(S, alert!.id);
      await expect(row).toContainText('Đã đóng', { timeout: 20_000 });
      await desk.spotlight(row, 'Đã đóng', { zoom: 1.5 });
      await desk.click(mainNav(S).getByRole('button', { name: 'Lịch sử cảnh báo', exact: true }), { zoom: false });
      await desk.type(S.getByPlaceholder('Tìm mã máy hoặc mã công việc'), machineId);
      const history = S.getByRole('row').filter({ hasText: alert!.id }).first();
      await expect(history).toBeVisible();
      await desk.spotlight(history, 'Đã ghi nhận kết quả', { zoom: 1.5 });
    });

    await scene('Kết thúc', async () => {
      await Promise.all([desk.caption(null, null), phone.caption(null, null)]);
      await Promise.all([
        desk.card('MaintAI', 'Phát hiện sớm · Giao đúng người · Hướng dẫn có kiểm chứng · Khép vòng phản hồi', 0),
        phone.card('MaintAI', 'Cảm ơn đã theo dõi!', 0),
      ]);
      await S.waitForTimeout(END_HOLD_MS);
    });
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    for (const [d, name] of [[desk, 'truong-ca'], [phone, 'ky-thuat-vien']] as const) {
      await d.context.tracing.stop(failed ? { path: path.join(out, `trace-${name}.zip`) } : undefined).catch(() => undefined);
    }
    if (alert) await api.closeAlert(alert.id); // demo dừng giữa chừng: đóng cảnh báo để lần sau chạy lại sạch
    await api.dispose();
    for (const [d, name] of [[desk, 'truong-ca'], [phone, 'ky-thuat-vien']] as const) {
      const v = d.page.video();
      await d.context.close();
      if (v) { await v.saveAs(path.join(out, `${name}.webm`)); await v.delete(); }
    }
    fs.rmSync(raw, { recursive: true, force: true });
    console.log(`[demo] ${failed ? 'DỪNG GIỮA CHỪNG' : 'xong'}: ${out}${failed ? ' (có trace-*.zip: npx playwright show-trace <file>)' : ''}`);
  }
});
