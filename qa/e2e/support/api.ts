import { expect, request, type APIRequestContext, type APIResponse } from '@playwright/test';

type RequestOptions = Parameters<APIRequestContext['fetch']>[1];
import { BASE_URL, E2E_MARK, INGEST_KEY, OTP_CODE, SUP_PASS, SUP_USER, TECH } from './env';

/**
 * Helper API cho Bậc 5–6: chuẩn bị dữ liệu (Given) và dọn dẹp, đi qua nginx như simulator và FE.
 * Kịch bản kiểm tra chính (When/Then) chạy trên trình duyệt, không qua helper này.
 */

/** Bản ghi kích hoạt luật HDF (ΔT < 8,6 K và tốc độ < 1380 rpm): có cảnh báo bất kể model trả gì (doer-checker). */
export const HDF_VALUES = { airTemperatureK: 302.0, processTemperatureK: 309.0, rotationalSpeedRpm: 1300, torqueNm: 60.0, toolWearMin: 50 };

const CLOSED_ALERT = ['closed', 'false-alarm'];
const OPEN_WORK_ORDER = ['Chờ tiếp nhận', 'Đang xử lý'];
export const CLEANUP_REASON = `${E2E_MARK}: dọn dữ liệu kiểm thử`;

export interface ApiAlert { id: string; machineId: string; area: string; status: string }
export interface ApiWorkOrder {
  id: string; alertId: string | null; machineId: string; area: string; status: string;
  assigneeId: number | null; assignee?: string | null;
}
export interface ApiMachine { id: string; area: string; status: string }

let seq = Date.now();
const nextSeq = () => ++seq;

async function json<T>(res: APIResponse, what: string): Promise<T> {
  expect(res.ok(), `${what}: HTTP ${res.status()} ${await res.text().catch(() => '')}`).toBeTruthy();
  return (await res.json()) as T;
}

export class MaintaiApi {
  private constructor(private readonly ctx: APIRequestContext) {}

  static async open(): Promise<MaintaiApi> {
    return new MaintaiApi(await request.newContext({ baseURL: BASE_URL }));
  }

  dispose() { return this.ctx.dispose(); }

  private auth(token: string) { return { Authorization: `Bearer ${token}` }; }

  /**
   * Gửi lại khi nginx trả 429 (limit_req 30 r/s mỗi IP): helper chạy nhanh hơn người dùng thật.
   * 429 của backend (cooldown OTP) là JSON và được trả nguyên cho người gọi.
   */
  private async send(method: 'GET' | 'POST', url: string, options: RequestOptions = {}): Promise<APIResponse> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.ctx.fetch(url, { ...options, method });
      const nginxLimit = res.status() === 429 && (res.headers()['content-type'] ?? '').includes('text/html');
      if (!nginxLimit || attempt >= 7) return res;
      await new Promise(r => setTimeout(r, Math.min(250 * 2 ** attempt, 4_000)));
    }
  }
  private get(url: string, options?: RequestOptions) { return this.send('GET', url, options); }
  private post(url: string, options?: RequestOptions) { return this.send('POST', url, options); }

  // ---- phiên ----
  async supervisorToken(username = SUP_USER, password = SUP_PASS): Promise<string> {
    const res = await this.post('/api/auth/supervisor/login', { data: { username, password } });
    return (await json<{ accessToken: string }>(res, `đăng nhập ${username}`)).accessToken;
  }

  private readonly techTokens = new Map<string, string>();

  /** Đăng nhập KTV qua OTP (dev). Tự chờ hết cooldown 30 s nếu số này vừa xin mã. Token được nhớ trong lượt chạy. */
  async technicianToken(phone: string): Promise<string> {
    const cached = this.techTokens.get(phone);
    if (cached) return cached;
    let res = await this.post('/api/auth/technician/otp', { data: { phone } });
    if (res.status() === 429) {
      await new Promise(r => setTimeout(r, 31_000));
      res = await this.post('/api/auth/technician/otp', { data: { phone } });
    }
    expect([200, 204], `xin OTP ${phone}: ${await res.text()}`).toContain(res.status());
    const verify = await this.post('/api/auth/technician/verify', { data: { phone, code: OTP_CODE } });
    const token = (await json<{ accessToken: string }>(verify, `xác thực OTP ${phone}`)).accessToken;
    this.techTokens.set(phone, token);
    return token;
  }

  async me(token: string): Promise<{ id: number }> {
    return json(await this.get('/api/staff/me', { headers: this.auth(token) }), 'GET /api/staff/me');
  }

  // ---- đọc ----
  async machines(token: string) { return json<ApiMachine[]>(await this.get('/api/machines', { headers: this.auth(token) }), 'GET /api/machines'); }
  async alerts(token: string) { return json<ApiAlert[]>(await this.get('/api/alerts', { headers: this.auth(token) }), 'GET /api/alerts'); }
  async workOrders(token: string) { return json<ApiWorkOrder[]>(await this.get('/api/work-orders', { headers: this.auth(token) }), 'GET /api/work-orders'); }
  async alert(token: string, id: string) { return (await this.alerts(token)).find(a => a.id === id); }
  async workOrderOf(token: string, alertId: string) {
    return (await this.workOrders(token)).find(w => w.alertId === alertId && OPEN_WORK_ORDER.includes(w.status))
      ?? (await this.workOrders(token)).find(w => w.alertId === alertId);
  }

  /** KTV bấm "Tiếp nhận" qua API. Trả nguyên response để test kiểm cả trường hợp bị từ chối (403, 409). */
  async acknowledge(token: string, workOrderId: string) {
    return this.post(`/api/work-orders/${workOrderId}/acknowledge`, { headers: this.auth(token) });
  }

  async maintenanceBrief(token: string, workOrderId: string) {
    const res = await this.get(`/api/work-orders/${workOrderId}/maintenance-brief`, { headers: this.auth(token) });
    return res.ok() ? (await res.json()) as { status?: string; error?: string | null; recommendations?: { id: string; title: string; kind: string; referenceId: string; origin?: string }[] } : null;
  }

  // ---- Given: tạo cảnh báo thật qua hot path ----
  async ingest(machineId: string, values: Record<string, number> = HDF_VALUES) {
    return this.post('/api/ingest', {
      headers: { 'X-API-Key': INGEST_KEY },
      data: { machineId, seq: nextSeq(), values },
    });
  }

  /** Máy đang chạy, chưa có cảnh báo mở; ưu tiên khu `preferArea`. */
  async freeMachine(token: string, preferArea = 'Khu A'): Promise<ApiMachine> {
    const busy = new Set((await this.alerts(token)).filter(a => !CLOSED_ALERT.includes(a.status)).map(a => a.machineId));
    const free = (await this.machines(token)).filter(m => !busy.has(m.id) && m.status !== 'off-hours');
    expect(free.length, 'không còn máy trống cảnh báo để chạy E2E').toBeGreaterThan(0);
    // Lấy từ cuối danh sách để ít đụng các máy mà qa/api và simulator hay dùng.
    return [...free].reverse().find(m => m.area === preferArea) ?? free[free.length - 1];
  }

  /** Ingest một bản ghi HDF lên máy trống và chờ cảnh báo mới xuất hiện. */
  async raiseAlert(token: string, preferArea = 'Khu A'): Promise<ApiAlert> {
    const machine = await this.freeMachine(token, preferArea);
    const res = await this.ingest(machine.id);
    expect([200, 201, 202], `ingest ${machine.id}: ${await res.text()}`).toContain(res.status());
    let alert: ApiAlert | undefined;
    await expect.poll(async () => {
      alert = (await this.alerts(token)).find(a => a.machineId === machine.id && !CLOSED_ALERT.includes(a.status));
      return alert?.id;
    }, { message: `bản ghi HDF trên ${machine.id} không sinh cảnh báo`, timeout: 20_000 }).toBeTruthy();
    return alert!;
  }

  /** Chờ worker (Outbox → RAG → LLM → Guard) ghi xong brief có khuyến nghị cho công việc. */
  async waitForBrief(token: string, workOrderId: string, timeout = 120_000) {
    await expect.poll(async () => {
      const b = await this.maintenanceBrief(token, workOrderId);
      return Boolean(b?.recommendations?.length) && !['PENDING', 'GENERATING'].includes(b?.status ?? 'PENDING');
    }, { message: `worker chưa tạo xong hướng dẫn bảo trì cho ${workOrderId}`, timeout, intervals: [1_000, 2_000, 5_000] }).toBe(true);
    return (await this.maintenanceBrief(token, workOrderId))!;
  }

  /** Given "trưởng ca đã giao việc": giao qua API, trả công việc vừa tạo. */
  async assign(token: string, alertId: string, area: string, assigneeId: number | null = null): Promise<ApiWorkOrder> {
    const items = await json<{ items: { id: string }[] }>(
      await this.get(`/api/alerts/${alertId}/checklist`, { headers: this.auth(token) }), 'checklist');
    return json<ApiWorkOrder>(await this.post(`/api/alerts/${alertId}/assign`, {
      headers: this.auth(token),
      data: { area, title: `Kiểm tra và xử lý (${E2E_MARK})`, checklistIds: items.items.map(i => i.id), additionalInstructions: E2E_MARK, assigneeId },
    }), `giao ${alertId} cho ${area}`);
  }

  // ---- dọn dẹp: đưa cảnh báo về trạng thái đóng qua đúng luồng API ----
  /**
   * Giao khu của KTV dọn dẹp (nếu chưa có việc) → KTV đó tiếp nhận → cảnh báo sai.
   * Việc đang giao đích danh hoặc do người khác xử lý thì giao lại cho cả khu đó trước.
   * KTV dọn dẹp phải có mọi chứng chỉ an toàn mà checklist đòi (D2), nếu không server từ chối tiếp nhận (QA-E2E-02).
   * Không ném lỗi: dọn dẹp thất bại không được che kết quả của test, nhưng phải in ra.
   */
  async closeAlert(alertId: string) {
    const cleaner = TECH.khanh;
    const areaCode = cleaner.area.replace('Khu ', '');
    const step = async (what: string, res: APIResponse) => {
      if (!res.ok()) throw new Error(`${what}: HTTP ${res.status()} ${await res.text().catch(() => '')}`);
    };
    try {
      const sup = await this.supervisorToken();
      const alert = await this.alert(sup, alertId);
      if (!alert || CLOSED_ALERT.includes(alert.status)) return;
      const tech = await this.technicianToken(cleaner.phone);
      const techId = (await this.me(tech)).id;
      let wo = (await this.workOrders(sup)).find(w => w.alertId === alertId && OPEN_WORK_ORDER.includes(w.status));
      if (!wo) {
        wo = await this.assign(sup, alertId, cleaner.area);
      } else if (wo.area !== cleaner.area || (wo.assigneeId !== null && wo.assigneeId !== techId)) {
        wo = await json<ApiWorkOrder>(await this.post(`/api/work-orders/${wo.id}/reassign`, {
          headers: this.auth(sup), data: { areaCode, assigneeId: null, note: CLEANUP_REASON },
        }), 'reassign');
      }
      if (wo.status === 'Chờ tiếp nhận') await step('tiếp nhận', await this.post(`/api/work-orders/${wo.id}/acknowledge`, { headers: this.auth(tech) }));
      await step('cảnh báo sai', await this.post(`/api/work-orders/${wo.id}/false-alert`, { headers: this.auth(tech), data: { reason: CLEANUP_REASON } }));
    } catch (e) {
      console.warn(`[e2e] không dọn được cảnh báo ${alertId}:`, e instanceof Error ? e.message : e);
    }
  }
}
