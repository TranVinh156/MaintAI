import type { Browser, BrowserContext, BrowserContextOptions, ElementHandle, Locator, Page } from '@playwright/test';

/**
 * "Đạo diễn" cho video demo: điều khiển camera và lớp phủ trên một trang Playwright.
 *
 * - Camera: zoom/pan bằng CSS transform trên <body>. Để hộp thoại, toast (position: fixed) không lệch khi zoom,
 *   trang được chuyển sang cuộn trong #root, cửa sổ không bao giờ cuộn (body luôn nằm ở gốc toạ độ).
 * - Khung đỏ, con trỏ, phụ đề, thẻ tiêu đề nằm trong một lớp phủ gắn thẳng vào <html>, ngoài <body>, nên không bị
 *   zoom theo và có `pointer-events: none`, Playwright vẫn bấm xuyên qua được.
 * - Mọi thao tác vẫn là thao tác thật của Playwright (click, check, pressSequentially): hiệu ứng chỉ để người xem dễ theo.
 *
 * Tốc độ: DEMO_SPEED nhân mọi khoảng dừng (0.4 = tập dượt nhanh, 1 = trình chiếu, 1.5 = thuyết minh chậm).
 */

const SPEED = Math.min(Math.max(Number(process.env.DEMO_SPEED) || 1, 0.1), 5);
const scaled = (ms: number) => Math.round(ms * SPEED);

/** Nhịp cơ bản (ms) trước khi nhân DEMO_SPEED. */
const BEAT = {
  camera: 850, // thời gian zoom vào/ra
  cursor: 650, // con trỏ lướt tới nút
  press: 350, // sau hiệu ứng nhấn, trước khi bấm thật
  hold: 600, // giữ camera sau khi bấm (hộp thoại mở trong lúc zoom sẽ lệch tâm tới khi camera lùi ra)
  settle: 700, // sau khi camera lùi ra, để người xem thấy kết quả
  read: 2600, // thời gian đọc một vùng được khoanh
  typeDelay: 45, // mỗi ký tự khi gõ
};

export interface DirectorOptions {
  /** Nhãn góc màn hình, ví dụ "Trưởng ca · máy tính". */
  role: string;
  /** Hệ số zoom mặc định khi bấm/khoanh vùng. */
  zoom?: number;
  /** Giao diện điện thoại: chạm (vòng tròn) thay cho mũi tên chuột, chữ phụ đề nhỏ hơn. */
  touch?: boolean;
  /** Thư mục lưu ảnh chụp tại thời điểm zoom sâu nhất của mỗi thao tác (để làm slide/báo cáo). */
  snapshots?: string;
  /** Tiền tố tên ảnh, ví dụ "truong-ca". */
  name?: string;
}

let snapCounter = 0;

export interface ActOptions {
  /** Chú thích hiện cạnh khung đỏ. */
  note?: string;
  /** false: không zoom (dùng cho dropdown, popover định vị theo toạ độ màn hình). Số: hệ số zoom riêng. */
  zoom?: number | false;
  /** Giữ nguyên camera sau thao tác để thao tác kế tiếp lia thẳng tới, không zoom ra rồi vào lại. */
  keepZoom?: boolean;
  /** Thời gian giữ cảnh (ms, trước khi nhân DEMO_SPEED). */
  hold?: number;
}

interface Runtime {
  ensure(): void;
  reveal(el: Element): Promise<boolean>;
  mark(el: Element, o: { note: string | null; dim: boolean }): void;
  unmark(): void;
  zoomTo(el: Element, scale: number, ms: number): number;
  resetZoom(ms: number): void;
  cursorTo(el: Element, ms: number): void;
  press(): void;
  describe(el: Element): string;
  caption(scene: string | null, text: string | null): void;
  card(title: string | null, subtitle?: string): void;
}

declare global {
  interface Window { __demo: Runtime }
}

/**
 * Chạy trong trang (addInitScript): phải tự chứa, không tham chiếu biến bên ngoài.
 * Playwright tuần tự hoá hàm này bằng toString().
 */
function pageRuntime(cfg: { role: string; touch: boolean }) {
  const w = window as unknown as { __demo?: Runtime };
  if (w.__demo) return;

  const ACCENT = '#ff4d1c';
  const CSS = `
html.__demo, html.__demo > body { height: 100%; overflow: hidden !important; }
html.__demo #root { height: 100%; overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
html.__demo > body { transform-origin: 0 0; transition-property: transform; transition-timing-function: cubic-bezier(.65,0,.35,1); }
#__demo-layer { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; }
#__demo-layer * { box-sizing: border-box; }
.__demo-ring { position: fixed; left: 0; top: 0; border: 3px solid ${ACCENT}; border-radius: 10px; opacity: 0;
  box-shadow: 0 0 0 2px #fff, 0 0 18px 4px rgba(255,77,28,.55); transition: opacity .25s ease, box-shadow .35s ease; }
.__demo-ring.on { opacity: 1; animation: __demo-pulse 1.3s ease-in-out infinite; }
.__demo-ring.dim { box-shadow: 0 0 0 2px #fff, 0 0 18px 4px rgba(255,77,28,.55), 0 0 0 200vmax rgba(9,16,32,.42); }
@keyframes __demo-pulse { 0%,100% { border-color: ${ACCENT}; } 50% { border-color: #ffb199; } }
.__demo-note { position: fixed; left: 0; top: 0; max-width: min(420px, calc(100vw - 24px)); padding: 8px 12px; border-radius: 8px;
  background: ${ACCENT}; color: #fff; font-size: ${cfg.touch ? 13 : 15}px; font-weight: 600; line-height: 1.35;
  box-shadow: 0 6px 20px rgba(0,0,0,.25); opacity: 0; transition: opacity .25s ease; }
.__demo-note.on { opacity: 1; }
.__demo-cursor { position: fixed; left: 0; top: 0; width: 30px; height: 30px; transition-property: transform, opacity;
  transition-timing-function: cubic-bezier(.45,0,.25,1); filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); opacity: 0; }
.__demo-cursor.on { opacity: 1; }
.__demo-cursor.touch { width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; background: rgba(255,77,28,.28);
  border: 2px solid rgba(255,255,255,.9); filter: none; }
.__demo-ripple { position: fixed; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; border: 3px solid ${ACCENT};
  animation: __demo-ripple .6s ease-out forwards; }
@keyframes __demo-ripple { from { transform: scale(.4); opacity: 1; } to { transform: scale(3.6); opacity: 0; } }
.__demo-caption { position: fixed; top: ${cfg.touch ? 8 : 10}px; left: 50%; transform: translate(-50%, -8px);
  width: max-content; max-width: ${cfg.touch ? 'calc(100vw - 16px)' : 'min(880px, 72vw)'};
  padding: ${cfg.touch ? '8px 12px' : '10px 18px'}; border-radius: 12px; background: rgba(12,18,32,.88); color: #fff;
  box-shadow: 0 10px 30px rgba(0,0,0,.3); opacity: 0; transition: opacity .3s ease, transform .3s ease; }
.__demo-caption.on { opacity: 1; transform: translate(-50%, 0); }
.__demo-scene { display: block; margin-bottom: 3px; color: #ffb199; font-size: ${cfg.touch ? 11 : 12}px; font-weight: 700;
  letter-spacing: .06em; text-transform: uppercase; }
.__demo-text { display: block; font-size: ${cfg.touch ? 13 : 17}px; line-height: 1.4; }
.__demo-role { position: fixed; left: 10px; bottom: 10px; padding: 5px 10px; border-radius: 999px; background: rgba(12,18,32,.78);
  color: #fff; font-size: 12px; font-weight: 600; letter-spacing: .02em; }
.__demo-card { position: fixed; inset: 0; display: grid; place-content: center; gap: 14px; padding: 32px; text-align: center;
  background: radial-gradient(circle at 30% 20%, #1f4fa8 0%, #0d2457 55%, #071430 100%); color: #fff;
  opacity: 0; transition: opacity .45s ease; }
.__demo-card.on { opacity: 1; }
.__demo-card h1 { margin: 0; font-size: ${cfg.touch ? 30 : 52}px; font-weight: 700; letter-spacing: -.02em; }
.__demo-card p { margin: 0 auto; max-width: 780px; font-size: ${cfg.touch ? 15 : 21}px; line-height: 1.5; color: rgba(255,255,255,.82); white-space: pre-line; }
`;

  interface Mark { el: Element; ring: HTMLElement; note: HTMLElement | null }
  const marks: Mark[] = [];
  let layer: HTMLElement | null = null;
  let cursor: HTMLElement | null = null;
  let cursorPos = { x: innerWidth * 0.62, y: innerHeight * 0.78 };
  let raf = 0;

  const el = (tag: string, cls: string, parent: HTMLElement) => {
    const node = document.createElement(tag);
    node.className = cls;
    parent.appendChild(node);
    return node;
  };

  function ensure() {
    const root = document.documentElement;
    root.classList.add('__demo');
    if (!document.getElementById('__demo-style')) {
      const style = document.createElement('style');
      style.id = '__demo-style';
      style.textContent = CSS;
      (document.head ?? root).appendChild(style);
    }
    if (layer?.isConnected) return;
    layer = document.createElement('div');
    layer.id = '__demo-layer';
    layer.setAttribute('aria-hidden', 'true');
    root.appendChild(layer); // ngoài <body>: không bị camera zoom
    const caption = el('div', '__demo-caption', layer);
    el('span', '__demo-scene', caption);
    el('span', '__demo-text', caption);
    el('div', '__demo-role', layer).textContent = cfg.role;
    cursor = el('div', cfg.touch ? '__demo-cursor touch' : '__demo-cursor', layer);
    if (!cfg.touch) {
      cursor.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2.5v17.2l4.6-4.4 3.1 6.9 3-1.3-3.1-6.8h6.3z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    }
    cursor.style.transform = `translate(${cursorPos.x}px, ${cursorPos.y}px)`;
    const card = el('div', '__demo-card', layer);
    el('h1', '', card);
    el('p', '', card);
  }

  function track() {
    for (const m of marks) {
      if (!m.el.isConnected) { m.ring.classList.remove('on'); m.note?.classList.remove('on'); continue; }
      const r = m.el.getBoundingClientRect();
      const pad = 6;
      Object.assign(m.ring.style, {
        transform: `translate(${r.left - pad}px, ${r.top - pad}px)`,
        width: `${r.width + pad * 2}px`,
        height: `${r.height + pad * 2}px`,
      });
      if (m.note) {
        const nw = m.note.offsetWidth, nh = m.note.offsetHeight;
        const below = r.bottom + pad + 10 + nh < innerHeight - 8;
        const x = Math.min(Math.max(8, r.left + r.width / 2 - nw / 2), innerWidth - nw - 8);
        const y = below ? r.bottom + pad + 10 : Math.max(8, r.top - pad - 10 - nh);
        m.note.style.transform = `translate(${x}px, ${y}px)`;
      }
    }
    raf = marks.length ? requestAnimationFrame(track) : 0;
  }

  const body = () => document.body;
  /** Hệ số zoom hiện tại và vị trí gốc của <body> trên màn hình (đọc được cả khi đang chuyển cảnh). */
  function camera() {
    const b = body().getBoundingClientRect();
    return { s: b.width / (body().offsetWidth || innerWidth) || 1, x: b.left, y: b.top };
  }

  const runtime: Runtime = {
    ensure,

    /** Cuộn mượt cho phần tử vào giữa khung nhìn nếu đang bị khuất; chờ cuộn xong. */
    reveal(target) {
      ensure();
      const r = target.getBoundingClientRect();
      const top = 72; // chừa thanh tiêu đề dính 64px
      if (r.top >= top && r.bottom <= innerHeight - 8 && r.left >= 0 && r.right <= innerWidth) return Promise.resolve(false);
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      return new Promise(resolve => {
        let last = '', same = 0, frames = 0;
        const tick = () => {
          const q = target.getBoundingClientRect();
          const key = `${q.top.toFixed(1)}:${q.left.toFixed(1)}`;
          same = key === last ? same + 1 : 0;
          last = key;
          if (same >= 6 || ++frames > 180) resolve(true); else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },

    mark(target, o) {
      ensure();
      const ring = el('div', o.dim ? '__demo-ring dim' : '__demo-ring', layer!);
      const note = o.note ? el('div', '__demo-note', layer!) : null;
      if (note) note.textContent = o.note;
      marks.push({ el: target, ring, note });
      if (!raf) track();
      requestAnimationFrame(() => { ring.classList.add('on'); note?.classList.add('on'); });
    },

    unmark() {
      for (const m of marks.splice(0)) {
        m.ring.classList.remove('on');
        m.note?.classList.remove('on');
        setTimeout(() => { m.ring.remove(); m.note?.remove(); }, 300);
      }
    },

    /** Lia và zoom camera để phần tử nằm giữa màn hình; không để lộ ra ngoài mép trang. */
    zoomTo(target, scale, ms) {
      ensure();
      const vw = innerWidth, vh = innerHeight;
      const cam = camera();
      const r = target.getBoundingClientRect();
      const lx = (r.left - cam.x) / cam.s, ly = (r.top - cam.y) / cam.s, lw = r.width / cam.s, lh = r.height / cam.s;
      let s = Math.min(scale, (vw * 0.88) / Math.max(lw, 1), (vh * 0.72) / Math.max(lh, 1));
      if (s < 1.08) s = 1;
      const cx = lx + lw / 2, cy = ly + lh / 2;
      const tx = Math.min(0, Math.max(vw - s * vw, vw / 2 - s * cx));
      const ty = Math.min(0, Math.max(vh - s * vh, vh / 2 - s * cy));
      body().style.transitionDuration = `${ms}ms`;
      body().style.transform = s === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${s})`;
      return s;
    },

    resetZoom(ms) {
      body().style.transitionDuration = `${ms}ms`;
      body().style.transform = '';
    },

    cursorTo(target, ms) {
      ensure();
      const r = target.getBoundingClientRect();
      cursorPos = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (!cursor) return;
      if (cfg.touch) {
        // Ngón tay không "lướt" trên màn hình: vòng chạm hiện thẳng tại chỗ rồi mờ đi sau khi chạm.
        cursor.style.transitionDuration = '0ms';
        cursor.style.transform = `translate(${cursorPos.x}px, ${cursorPos.y}px)`;
        void cursor.offsetWidth;
        cursor.style.transitionDuration = `${Math.min(ms, 250)}ms`;
        cursor.classList.add('on');
        return;
      }
      cursor.classList.add('on');
      cursor.style.transitionDuration = `${ms}ms`;
      // Đầu mũi tên (góc trên trái của SVG) chạm tâm nút.
      cursor.style.transform = `translate(${cursorPos.x - 4}px, ${cursorPos.y - 2}px)`;
    },

    press() {
      ensure();
      const ripple = el('div', '__demo-ripple', layer!);
      ripple.style.left = `${cursorPos.x}px`;
      ripple.style.top = `${cursorPos.y}px`;
      setTimeout(() => ripple.remove(), 700);
      if (cfg.touch) setTimeout(() => cursor?.classList.remove('on'), 450);
    },

    /** Tên ngắn của phần tử (nhãn, aria-label, chữ hiển thị) để đặt tên ảnh chụp. */
    describe(target) {
      const labelled = (target as HTMLInputElement).labels?.[0]?.textContent;
      const text = (target as HTMLElement).innerText?.trim().split('\n')[0];
      return target.getAttribute('aria-label') ?? labelled ?? (text || target.getAttribute('placeholder') || target.tagName.toLowerCase());
    },

    caption(scene, text) {
      ensure();
      const box = layer!.querySelector<HTMLElement>('.__demo-caption')!;
      if (!text) { box.classList.remove('on'); return; }
      box.querySelector('.__demo-scene')!.textContent = scene ?? '';
      (box.querySelector('.__demo-scene') as HTMLElement).style.display = scene ? 'block' : 'none';
      box.querySelector('.__demo-text')!.textContent = text;
      box.classList.add('on');
    },

    card(title, subtitle) {
      ensure();
      const card = layer!.querySelector<HTMLElement>('.__demo-card')!;
      if (!title) { card.classList.remove('on'); return; }
      card.querySelector('h1')!.textContent = title;
      card.querySelector('p')!.textContent = subtitle ?? '';
      card.classList.add('on');
    },
  };

  w.__demo = runtime;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensure, { once: true });
  else ensure();
}

export class Director {
  /** Camera đang zoom (hệ số > 1): release() mới cần chờ zoom ra. */
  private zoomed = false;

  private constructor(readonly context: BrowserContext, readonly page: Page, private readonly options: DirectorOptions) {}

  /** Tạo context + trang có sẵn lớp phủ demo. */
  static async open(browser: Browser, contextOptions: BrowserContextOptions, options: DirectorOptions) {
    const context = await browser.newContext(contextOptions);
    await context.addInitScript(pageRuntime, { role: options.role, touch: Boolean(options.touch) });
    const page = await context.newPage();
    return new Director(context, page, options);
  }

  private get zoom() { return this.options.zoom ?? 1.8; }

  /** Dừng theo nhịp demo (đã nhân DEMO_SPEED). */
  wait(ms: number) { return this.page.waitForTimeout(scaled(ms)); }

  /** Phụ đề trên cùng: tên cảnh + lời dẫn. */
  async caption(scene: string | null, text: string | null) {
    await this.page.evaluate(([s, t]) => window.__demo.caption(s, t), [scene, text] as const);
  }

  /** Thẻ tiêu đề toàn màn hình (mở đầu / kết thúc). `hold` = 0 thì giữ nguyên tới khi gọi `hideCard`. */
  async card(title: string, subtitle = '', hold = 3200) {
    await this.page.evaluate(([t, s]) => window.__demo.card(t, s), [title, subtitle] as const);
    if (hold > 0) { await this.wait(hold); await this.hideCard(); }
  }

  async hideCard() {
    await this.page.evaluate(() => window.__demo.card(null));
    await this.page.waitForTimeout(500);
  }

  /** Khoanh vùng + làm tối phần còn lại + zoom, không thao tác. Dùng để giải thích một khu vực màn hình. */
  async spotlight(target: Locator, note?: string, options: ActOptions = {}) {
    const el = await this.focus(target, { ...options, note }, true);
    await this.snapshot(el, note);
    await this.wait(options.hold ?? BEAT.read);
    await this.release(options);
  }

  /** Khoanh nút, zoom vào, đưa con trỏ tới, hiệu ứng nhấn rồi bấm thật; camera lùi ra để thấy kết quả. */
  async click(target: Locator, options: ActOptions = {}) {
    await this.pointAt(target, options, BEAT.cursor);
    await this.page.evaluate(() => window.__demo.press());
    await this.wait(BEAT.press);
    await target.click();
    await this.wait(options.hold ?? BEAT.hold);
    const wasZoomed = this.zoomed;
    await this.release(options);
    if (wasZoomed && !options.keepZoom) await this.wait(BEAT.settle);
  }

  /** Như click nhưng dùng `check()` (checkbox Radix): nhịp nhanh hơn để tích nhiều mục liên tiếp. */
  async check(target: Locator, options: ActOptions = {}) {
    await this.pointAt(target, options, BEAT.cursor / 2);
    await this.page.evaluate(() => window.__demo.press());
    await target.check();
    await this.wait(options.hold ?? BEAT.hold / 2);
    await this.release(options);
  }

  /** Khoanh ô nhập, zoom vào và gõ từng ký tự để người xem đọc kịp. */
  async type(target: Locator, text: string, options: ActOptions = {}) {
    await this.pointAt(target, options, BEAT.cursor);
    await target.fill('');
    await target.pressSequentially(text, { delay: Math.max(8, scaled(BEAT.typeDelay)) });
    await this.wait(options.hold ?? BEAT.hold);
    await this.release(options);
  }

  /** Khoanh + zoom rồi lướt con trỏ tới tâm phần tử. */
  private async pointAt(target: Locator, options: ActOptions, cursorMs: number) {
    const el = await this.focus(target, options, false);
    await el.evaluate((e, ms) => window.__demo.cursorTo(e, ms), scaled(cursorMs));
    await this.wait(cursorMs + 80);
    await this.snapshot(el, options.note);
  }

  /** Đưa camera về toàn cảnh. */
  async resetCamera() {
    await this.page.evaluate(ms => window.__demo.resetZoom(ms), scaled(BEAT.camera));
    if (this.zoomed) await this.wait(BEAT.camera + 80);
    this.zoomed = false;
  }

  private async focus(target: Locator, options: ActOptions, dim: boolean): Promise<ElementHandle<Element>> {
    await target.waitFor({ state: 'visible' });
    const el = await target.elementHandle();
    if (!el) throw new Error(`demo: không tìm thấy phần tử ${target}`);
    await el.evaluate(e => window.__demo.reveal(e));
    await el.evaluate((e, o) => window.__demo.mark(e, o), { note: options.note ?? null, dim });
    const zoom = options.zoom === undefined ? this.zoom : options.zoom;
    let applied = 1;
    if (zoom && zoom > 1) applied = await el.evaluate((e, a) => window.__demo.zoomTo(e, a.zoom, a.ms), { zoom, ms: scaled(BEAT.camera) });
    else if (this.zoomed) await this.page.evaluate(ms => window.__demo.resetZoom(ms), scaled(BEAT.camera));
    // Camera đổi (vào, lia, hoặc ra vì phần tử quá lớn) thì chờ chuyển cảnh xong; không thì chỉ chờ khung đỏ hiện.
    if (applied > 1 || this.zoomed) await this.wait(BEAT.camera + 80); else await this.wait(350);
    this.zoomed = applied > 1;
    return el;
  }

  private async snapshot(el: ElementHandle<Element>, note?: string) {
    const dir = this.options.snapshots;
    if (!dir) return;
    const label = note ?? await el.evaluate(e => window.__demo.describe(e)).catch(() => 'buoc');
    const slug = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48).toLowerCase();
    const file = `${String(++snapCounter).padStart(3, '0')}-${this.options.name ?? 'trang'}-${slug || 'buoc'}.png`;
    await this.page.screenshot({ path: `${dir}/${file}` }).catch(() => undefined);
  }

  private async release(options: ActOptions) {
    await this.page.evaluate(() => window.__demo.unmark()).catch(() => undefined);
    if (!options.keepZoom) await this.resetCamera();
  }
}
