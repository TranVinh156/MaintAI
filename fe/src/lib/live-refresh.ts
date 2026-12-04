/**
 * Lịch tải lại dữ liệu vận hành khi nhận sự kiện SSE (src/app/workspace.tsx).
 *
 * - Sự kiện khẩn (có cảnh báo mới, máy mất kết nối, cảnh báo bị chuyển cấp): tải lại ngay. Trước đây mọi sự kiện
 *   chờ debounce 800 ms, chiếm ~95% độ trễ cảnh báo đầu–cuối đo được (docs/kiem-thu.md §6.1).
 * - Sự kiện thường: gom trong 800 ms, nhưng không hoãn quá 2 s kể từ sự kiện đầu tiên đang chờ. Đợt gửi 47 máy liền
 *   của simulator từng đặt lại hẹn giờ ~50 lần, đẩy cảnh báo lên 2,3 s.
 * - Mỗi lúc chỉ một lượt tải. Sự kiện đến khi đang tải thì tải thêm đúng một lượt sau đó: lượt đang chạy có thể đã
 *   đọc trước khi dữ liệu mới được ghi, và hai lượt chạy song song có thể về sai thứ tự (cũ ghi đè mới).
 */
export const REFRESH_DEBOUNCE_MS = 800;
export const REFRESH_MAX_WAIT_MS = 2000;

/** Sự kiện SSE (backend: HotPathService, Watchdog, WorkflowService) cần hiện ngay cho trưởng ca. */
export function isUrgentEvent(type: string, rawData: unknown): boolean {
  let data: { alertIsNew?: unknown; status?: unknown } = {};
  if (typeof rawData === 'string') {
    try { data = JSON.parse(rawData) ?? {}; } catch { /* dữ liệu không phải JSON: coi là sự kiện thường */ }
  }
  switch (type) {
    case 'reading.ingested': return data.alertIsNew === true;
    case 'machine.stale': return true; // Watchdog vừa mở cảnh báo mất kết nối
    case 'alert.updated': return data.status === 'escalated';
    default: return false;
  }
}

export interface RefreshScheduler {
  notify(urgent: boolean): void;
  stop(): void;
}

export function createRefreshScheduler(load: () => Promise<unknown>): RefreshScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstPendingAt: number | null = null;
  let loading = false;
  let again = false;
  let stopped = false;

  const run = () => {
    clearTimeout(timer);
    timer = undefined;
    firstPendingAt = null;
    if (stopped) return;
    if (loading) { again = true; return; }
    loading = true;
    load().catch(() => undefined).finally(() => {
      loading = false;
      if (again && !stopped) { again = false; run(); }
    });
  };

  return {
    notify(urgent) {
      if (stopped) return;
      if (urgent) { run(); return; }
      const now = Date.now();
      firstPendingAt ??= now;
      clearTimeout(timer);
      timer = setTimeout(run, Math.max(0, Math.min(REFRESH_DEBOUNCE_MS, firstPendingAt + REFRESH_MAX_WAIT_MS - now)));
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
