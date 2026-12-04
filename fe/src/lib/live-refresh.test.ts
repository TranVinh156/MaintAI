import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRefreshScheduler, isUrgentEvent, REFRESH_DEBOUNCE_MS, REFRESH_MAX_WAIT_MS } from './live-refresh';

// Bậc 1 — unit: khi nào FE tải lại dữ liệu sau sự kiện SSE (độ trễ cảnh báo đầu–cuối, docs/kiem-thu.md §6.1).
describe('isUrgentEvent', () => {
  it.each([
    ['reading.ingested', { alertId: 'CB-0001', alertIsNew: true }, true],
    ['reading.ingested', { alertId: 'CB-0001', alertIsNew: false }, false],
    ['reading.ingested', { machineId: 'CNCA0001', level: 'normal' }, false],
    ['machine.stale', { machineId: 'CNCA0001' }, true],
    ['alert.updated', { alertId: 'CB-0001', status: 'escalated' }, true],
    ['alert.updated', { alertId: 'CB-0001', status: 'closed' }, false],
    ['brief.updated', { workOrderId: 'CV-0001' }, false],
    ['work_order.created', { workOrderId: 'CV-0001' }, false],
  ] as const)('%s %j -> %s', (type, data, urgent) => {
    expect(isUrgentEvent(type, JSON.stringify(data))).toBe(urgent);
  });

  it('treats a non-JSON payload as a normal event', () => {
    expect(isUrgentEvent('reading.ingested', 'not json')).toBe(false);
    expect(isUrgentEvent('reading.ingested', undefined)).toBe(false);
  });
});

describe('createRefreshScheduler', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** load() giả: mỗi lượt trả một promise mà test tự quyết lúc xong. */
  function manualLoad() {
    const pending: (() => void)[] = [];
    const load = vi.fn(() => new Promise<void>(resolve => { pending.push(resolve); }));
    const finish = async () => { pending.shift()?.(); await vi.advanceTimersByTimeAsync(0); };
    return { load, finish };
  }

  it('loads at once for an urgent event', () => {
    const { load } = manualLoad();
    createRefreshScheduler(load).notify(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('debounces normal events and restarts the wait on each one', async () => {
    const { load } = manualLoad();
    const s = createRefreshScheduler(load);
    s.notify(false);
    await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS - 100);
    s.notify(false);
    await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS - 100);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never postpones a load more than the max wait during a burst of events', async () => {
    const start = Date.now();
    const loadedAt: number[] = [];
    const s = createRefreshScheduler(async () => { loadedAt.push(Date.now() - start); });
    // đợt gửi của simulator: một sự kiện mỗi 25 ms trong 5 s (debounce thuần sẽ chỉ tải ở 5 775 ms)
    for (let t = 0; t < 5000; t += 25) {
      s.notify(false);
      await vi.advanceTimersByTimeAsync(25);
    }
    expect(loadedAt).toEqual([REFRESH_MAX_WAIT_MS, 2 * REFRESH_MAX_WAIT_MS]);
  });

  it('runs one more load after the current one when events arrive meanwhile, and never two at once', async () => {
    const { load, finish } = manualLoad();
    const s = createRefreshScheduler(load);
    s.notify(true);
    s.notify(true);
    s.notify(true);
    s.notify(false);
    await vi.advanceTimersByTimeAsync(REFRESH_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(1);
    await finish();
    expect(load).toHaveBeenCalledTimes(2);
    await finish();
    await vi.advanceTimersByTimeAsync(REFRESH_MAX_WAIT_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps refreshing after a failed load', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(undefined);
    const s = createRefreshScheduler(load);
    s.notify(true);
    await vi.advanceTimersByTimeAsync(0);
    s.notify(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does nothing after stop, including a queued load', async () => {
    const { load, finish } = manualLoad();
    const s = createRefreshScheduler(load);
    s.notify(true);
    s.notify(true); // xếp hàng một lượt nữa
    s.notify(false);
    s.stop();
    await finish();
    await vi.advanceTimersByTimeAsync(REFRESH_MAX_WAIT_MS);
    s.notify(true);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
