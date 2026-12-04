import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HDF_VALUES } from '../support/api';
import { BASE_URL, INGEST_KEY } from '../support/env';
import { expect, test } from '../support/fixtures';
import { loginSupervisor, openAlertsPage } from '../support/ui';

/**
 * Chỉ tiêu System latency (Chủ đề 3, mục 4): p95 ≤ 2 s từ khi nhận dữ liệu hợp lệ đến khi cảnh báo hiển thị,
 * không tính thời gian LLM tạo brief. Chạy bằng qa/e2e/perf/run.sh (dựng simulator theo nhịp cần đo), hoặc trực tiếp:
 *
 *   QA_API_BASE_URL=http://localhost:8090 PERF_LABEL=demo-30s npx playwright test -c playwright.perf.config.ts
 *
 * Mỗi mẫu: trang trưởng ca (màn Cảnh báo, đã đăng nhập, SSE đang mở) gửi một bản ghi HDF hợp lệ qua nginx bằng API key
 * như simulator, rồi chờ dòng cảnh báo mới có trong bảng. Mọi mốc lấy từ cùng một đồng hồ, performance.now() của trang:
 *
 *   t0  gửi POST /api/ingest
 *   t1  nhận phản hồi ingest: data contract → ML → bảng quyết định → ghi DB → COMMIT (pg_notify phát lúc COMMIT)
 *   tS  trình duyệt nhận sự kiện SSE reading.ingested mang mã cảnh báo
 *   tF  FE bắt đầu lần tải lại danh sách đã vẽ ra dòng cảnh báo (lịch tải lại: fe/src/lib/live-refresh.ts;
 *       trước 2026-12-02 mọi sự kiện chờ debounce 800 ms)
 *   tR  ba yêu cầu machines / alerts / work-orders của lần tải lại đó xong
 *   tD  dòng cảnh báo có trong DOM, lấy ở khung hình kế tiếp (requestAnimationFrame), tức lúc trình duyệt vẽ
 *
 * Biến môi trường: PERF_SAMPLES (100), PERF_LABEL (adhoc), PERF_MAX_P95_MS (2000), PERF_SIM_INTERVAL_S (ghi vào kết quả),
 * PERF_TIMEOUT_MS (15000: quá hạn này thì mẫu tính là không hiển thị, ∞).
 */

const SAMPLES = Number(process.env.PERF_SAMPLES ?? 100);
const LABEL = process.env.PERF_LABEL ?? 'adhoc';
const MAX_P95_MS = Number(process.env.PERF_MAX_P95_MS ?? 2000);
const TIMEOUT_MS = Number(process.env.PERF_TIMEOUT_MS ?? 15_000);
const SIM_INTERVAL_S = process.env.PERF_SIM_INTERVAL_S ?? null;
/** Nghỉ ngẫu nhiên giữa hai mẫu để không khóa pha với chu kỳ gửi của simulator. */
const GAP_MS: [number, number] = [1_000, 3_000];
/** Sau khi dọn dữ liệu: chờ lần tải lại do chính việc dọn gây ra (debounce 800 ms + tải) chạy xong. */
const SETTLE_MS = 2_500;

interface PerfEvent { type: string; t: number; alertId?: string; machineId?: string }
interface Fetch { path: string; start: number; end: number }
interface Raw {
  t0: number; t1: number; shownAt: number | null; status: number; alertId: string | null; alertIsNew: boolean | null;
  mode: string | null; alertSource: string | null; events: PerfEvent[]; fetches: Fetch[];
}
interface Sample {
  i: number; machineId: string; alertId: string; mode: string | null; alertSource: string | null;
  /** Mốc tính từ t0 (ms). shown = null: không hiển thị trong PERF_TIMEOUT_MS. */
  ingest: number; sse: number | null; refreshStart: number | null; refreshEnd: number | null; shown: number | null;
  /** Số sự kiện SSE đến giữa tS và tF (với debounce thuần, mỗi sự kiện đặt lại hẹn giờ 800 ms của FE). */
  debounceResets: number;
}

/** Ghi lại mọi sự kiện SSE mà FE đăng ký, trước listener của FE. Chạy trước mã của trang (addInitScript). */
function instrumentEventSource() {
  const w = window as unknown as { __perf: { events: PerfEvent[] } };
  w.__perf = { events: [] };
  const add = EventSource.prototype.addEventListener as unknown as (this: EventSource, type: string, ...rest: unknown[]) => void;
  const recorded = new WeakMap<EventSource, Set<string>>();
  EventSource.prototype.addEventListener = function (this: EventSource, type: string, ...rest: unknown[]) {
    const types = recorded.get(this) ?? new Set<string>();
    recorded.set(this, types);
    if (!types.has(type)) {
      types.add(type);
      add.call(this, type, (e: Event) => {
        let d: { alertId?: string; machineId?: string } = {};
        try { d = JSON.parse((e as MessageEvent).data); } catch { /* sự kiện không phải JSON */ }
        w.__perf.events.push({ type, t: performance.now(), alertId: d.alertId, machineId: d.machineId });
      });
    }
    add.call(this, type, ...rest);
  } as unknown as EventSource['addEventListener'];
}

/** Một mẫu, chạy trong trang. Không được dùng biến ngoài hàm: Playwright gửi mã nguồn của hàm sang trình duyệt. */
async function measureInPage(a: { machineId: string; seq: number; values: Record<string, number>; key: string; timeoutMs: number }): Promise<Raw> {
  const w = window as unknown as { __perf: { events: PerfEvent[] } };
  performance.clearResourceTimings();
  const from = w.__perf.events.length;
  let alertId: string | null = null;
  let seen = false;
  let shownAt: number | null = null;
  let done: () => void = () => undefined;
  const shown = new Promise<void>(resolve => { done = resolve; });
  const check = () => {
    if (seen || alertId === null) return;
    for (const td of Array.from(document.querySelectorAll('td'))) {
      if (td.textContent?.trim() === alertId) {
        seen = true;
        requestAnimationFrame(() => { shownAt = performance.now(); done(); });
        return;
      }
    }
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  const t0 = performance.now();
  const res = await fetch('/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': a.key },
    body: JSON.stringify({ machineId: a.machineId, seq: a.seq, values: a.values }),
  });
  const t1 = performance.now();
  const body = await res.json().catch(() => null) as
    { alert?: { id?: string; isNew?: boolean } | null; prediction?: { mode?: string; alertSource?: string } } | null;
  alertId = body?.alert?.id ?? null;
  check();
  if (alertId !== null) await Promise.race([shown, new Promise(r => setTimeout(r, a.timeoutMs))]);
  observer.disconnect();

  const fetches = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
    .map(r => ({ path: new URL(r.name).pathname, start: r.startTime, end: r.responseEnd }))
    .filter(r => ['/api/alerts', '/api/machines', '/api/work-orders'].includes(r.path));
  return {
    t0, t1, shownAt, status: res.status, alertId, alertIsNew: body?.alert?.isNew ?? null,
    mode: body?.prediction?.mode ?? null, alertSource: body?.prediction?.alertSource ?? null,
    events: w.__perf.events.slice(from), fetches,
  };
}

function toSample(i: number, machineId: string, r: Raw): Sample {
  const rel = (t: number | null) => (t === null ? null : Math.round((t - r.t0) * 10) / 10);
  const sse = r.events.find(e => e.type === 'reading.ingested' && e.alertId === r.alertId)?.t ?? null;
  // Lần tải lại đã vẽ ra dòng: lần GET /api/alerts muộn nhất kết thúc trước lúc dòng xuất hiện.
  const drew = r.shownAt === null ? undefined
    : r.fetches.filter(f => f.path === '/api/alerts' && f.end <= r.shownAt!).sort((x, y) => x.end - y.end).pop();
  const batch = drew ? r.fetches.filter(f => Math.abs(f.start - drew.start) < 50) : [];
  const refreshEnd = batch.length ? Math.max(...batch.map(f => f.end)) : null;
  const resets = sse === null || !drew ? 0 : r.events.filter(e => e.t > sse && e.t < drew.start).length;
  return {
    i, machineId, alertId: r.alertId!, mode: r.mode, alertSource: r.alertSource,
    ingest: rel(r.t1)!, sse: rel(sse), refreshStart: rel(drew?.start ?? null), refreshEnd: rel(refreshEnd), shown: rel(r.shownAt),
    debounceResets: resets,
  };
}

/** Phân vị theo hạng gần nhất (nearest-rank); mẫu không hiển thị tính là ∞. */
function quantile(sorted: number[], p: number) {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/**
 * Khoảng tin cậy 95% không giả định phân phối cho phân vị p (theo thống kê thứ tự):
 * số quan sát ≤ phân vị thật ~ Binomial(n, p). Trả hạng 1-based [l, u]; u = n + 1 nghĩa là không có cận trên trong mẫu.
 */
function quantileCiRanks(n: number, p: number, alpha = 0.05): [number, number] {
  const logPmf: number[] = [n * Math.log(1 - p)];
  for (let k = 0; k < n; k++) logPmf.push(logPmf[k] + Math.log((n - k) / (k + 1)) + Math.log(p / (1 - p)));
  const pmf = logPmf.map(Math.exp);
  const cdf: number[] = [];
  pmf.reduce((acc, v, k) => (cdf[k] = acc + v), 0);
  // l lớn nhất với P(B ≤ l − 1) ≤ α/2; u nhỏ nhất với P(B ≥ u) ≤ α/2. Khi đó P(X(l) ≤ phân vị ≤ X(u)) ≥ 1 − α.
  let l = 1;
  while (l < n && cdf[l] <= alpha / 2) l++;
  let u = n + 1;
  while (u > 1 && 1 - cdf[u - 2] <= alpha / 2) u--;
  return [l, u];
}

function stats(values: (number | null)[]) {
  const sorted = values.map(v => (v === null ? Infinity : v)).sort((a, b) => a - b);
  const finite = sorted.filter(Number.isFinite);
  const round = (v: number) => (Number.isFinite(v) ? Math.round(v) : null);
  return {
    n: sorted.length,
    mean: finite.length ? Math.round(finite.reduce((a, b) => a + b, 0) / finite.length) : null,
    p50: round(quantile(sorted, 0.5)), p90: round(quantile(sorted, 0.9)), p95: round(quantile(sorted, 0.95)),
    p99: round(quantile(sorted, 0.99)), max: round(sorted[sorted.length - 1]), missing: sorted.length - finite.length,
  };
}

const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);

test('p95 từ lúc nhận bản ghi hợp lệ đến lúc cảnh báo hiển thị trên màn trưởng ca', async ({ page, api, supToken }, testInfo) => {
  await page.addInitScript(instrumentEventSource);
  await loginSupervisor(page);
  await openAlertsPage(page);

  const ours: string[] = [];
  const samples: Sample[] = [];
  let discarded = 0;
  let cleanups = 0;
  const startedAt = new Date();

  const openAlerts = async () => (await api.alerts(supToken)).filter(a => !['closed', 'false-alarm'].includes(a.status));
  const freeMachines = async () => {
    const busy = new Set((await openAlerts()).map(a => a.machineId));
    return (await api.machines(supToken)).filter(m => !busy.has(m.id) && m.status !== 'off-hours').map(m => m.id);
  };
  /** Đóng cảnh báo của chính phép đo; nếu vẫn hết máy trống (simulator cũng mở cảnh báo) thì đóng mọi cảnh báo mở. */
  const cleanup = async (everything = false) => {
    cleanups++;
    const ids = everything ? (await openAlerts()).map(a => a.id) : ours.splice(0);
    for (const id of ids) await api.closeAlert(id);
    if (everything) ours.length = 0;
    await page.waitForTimeout(SETTLE_MS);
  };

  try {
    while (samples.length < SAMPLES) {
      let free = await freeMachines();
      if (free.length < 3) { await cleanup(); free = await freeMachines(); }
      if (free.length < 3) { await cleanup(true); free = await freeMachines(); }
      expect(free.length, 'không còn máy trống cảnh báo để đo').toBeGreaterThan(0);
      const machineId = free[Math.floor(Math.random() * free.length)];
      await page.waitForTimeout(GAP_MS[0] + Math.random() * (GAP_MS[1] - GAP_MS[0]));

      const raw = await page.evaluate(measureInPage, {
        machineId, seq: Date.now(), values: HDF_VALUES, key: INGEST_KEY, timeoutMs: TIMEOUT_MS,
      });
      expect(raw.status, `ingest ${machineId}`).toBeLessThan(300);
      if (!raw.alertId) { discarded++; continue; }
      ours.push(raw.alertId);
      if (!raw.alertIsNew) { discarded++; continue; } // máy vừa có cảnh báo mở từ simulator: không phải cảnh báo mới
      samples.push(toSample(samples.length + 1, machineId, raw));
      if (samples.length % 10 === 0) console.log(`[perf ${LABEL}] ${samples.length}/${SAMPLES} mẫu`);
    }
  } finally {
    await cleanup().catch(() => undefined);
  }

  const allEvents = await page.evaluate(() => (window as unknown as { __perf: { events: PerfEvent[] } }).__perf.events);
  const spanS = allEvents.length > 1 ? (allEvents[allEvents.length - 1].t - allEvents[0].t) / 1000 : 0;
  const sensorEvents = allEvents.filter(e => e.type === 'reading.ingested').length - samples.length;

  const endToEnd = stats(samples.map(s => s.shown));
  const sorted = samples.map(s => s.shown ?? Infinity).sort((a, b) => a - b);
  const [lo, hi] = quantileCiRanks(sorted.length, 0.95);
  const ci = [sorted[lo - 1], hi > sorted.length ? Infinity : sorted[hi - 1]].map(v => (Number.isFinite(v) ? Math.round(v) : null));
  const result = {
    label: LABEL,
    baseUrl: BASE_URL,
    startedAt: startedAt.toISOString(),
    durationS: Math.round((Date.now() - startedAt.getTime()) / 1000),
    simulatorIntervalS: SIM_INTERVAL_S === null ? null : Number(SIM_INTERVAL_S),
    sensorReadingsPerS: spanS > 0 ? Math.round((sensorEvents / spanS) * 100) / 100 : null,
    targetP95Ms: MAX_P95_MS,
    samples: samples.length,
    discarded,
    cleanups,
    modes: samples.reduce<Record<string, number>>((m, s) => ({ ...m, [`${s.mode}/${s.alertSource}`]: (m[`${s.mode}/${s.alertSource}`] ?? 0) + 1 }), {}),
    endToEnd,
    endToEndP95Ci95: { ranks: [lo, hi], ms: ci },
    milestones: {
      ingestResponse: stats(samples.map(s => s.ingest)),
      sseReceived: stats(samples.map(s => s.sse)),
      refreshStart: stats(samples.map(s => s.refreshStart)),
      refreshEnd: stats(samples.map(s => s.refreshEnd)),
    },
    stages: {
      hotPathHttp: stats(samples.map(s => s.ingest)),
      debounceWait: stats(samples.map(s => diff(s.refreshStart, s.sse))),
      refreshFetch: stats(samples.map(s => diff(s.refreshEnd, s.refreshStart))),
      render: stats(samples.map(s => diff(s.shown, s.refreshEnd))),
    },
    debounceResets: stats(samples.map(s => s.debounceResets)),
    over2s: samples.filter(s => s.shown === null || s.shown > 2000).length,
    samplesDetail: samples,
  };

  const dir = join(testInfo.project.testDir, 'results');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `alert-latency-${LABEL}-${startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  await testInfo.attach('alert-latency.json', { path: file, contentType: 'application/json' });

  const row = (name: string, s: ReturnType<typeof stats>) =>
    `${name.padEnd(22)} p50 ${String(s.p50).padStart(5)}  p90 ${String(s.p90).padStart(5)}  p95 ${String(s.p95).padStart(5)}  p99 ${String(s.p99).padStart(5)}  max ${String(s.max).padStart(5)}`;
  console.log([
    `\n[perf ${LABEL}] ${samples.length} mẫu, simulator ${SIM_INTERVAL_S ?? '?'} s, tải cảm biến ${result.sensorReadingsPerS} bản ghi/s → ${file}`,
    row('ingest → hiển thị', endToEnd),
    `${''.padEnd(22)} KTC 95% của p95: [${ci[0]}, ${ci[1] ?? '∞'}] ms; ${result.over2s} mẫu > 2 s`,
    row('  hot path (HTTP)', result.stages.hotPathHttp),
    row('  FE chờ trước khi tải lại', result.stages.debounceWait),
    row('  tải lại danh sách', result.stages.refreshFetch),
    row('  vẽ', result.stages.render),
  ].join('\n'));

  expect(endToEnd.p95 ?? Infinity, `p95 ingest → hiển thị (ms), chi tiết ở ${file}`).toBeLessThanOrEqual(MAX_P95_MS);
});
