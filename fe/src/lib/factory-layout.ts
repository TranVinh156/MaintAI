import type { Machine } from '@/domain';

/**
 * Mặt bằng nhà xưởng — nơi DUY NHẤT mô tả bố trí vật lý. Sửa ở đây để khớp bản vẽ thật của nhà máy.
 *
 * BỐ TRÍ MẪU TẠM (chưa có bản vẽ thật), dựng theo các nguyên tắc phổ biến của xưởng gia công CNC:
 *   - Luồng vật tư hình chữ U: nhập và xuất chung một đầu dock -> đi dọc phía bắc -> quay về dọc phía nam.
 *   - Bố trí theo công nghệ: máy tiện gần kho phôi/cưa cắt (phôi thanh), phay và trung tâm gia công kế tiếp,
 *     gia công tinh + QC gần đầu ra để hàng đạt đi thẳng sang đóng gói.
 *   - Lối xe nâng chạy suốt xưởng (~2,5 m); trong khu là lối đi bộ (~1,2 m) giữa hai dãy máy quay mặt vào nhau.
 *
 *   ┌ Nhận hàng ┐ ┌──── Khu A · Tiện ────┐ ┌──── Khu B · Phay ───┐ ┌ Dụng cụ ┐
 *   │ KCS · phôi│ │ D2 ▢ ▢ ▢ ▢ ▢ ▢       │ │ D2 ▢ ▢ ▢ ▢ ▢        │ │ bảo trì │
 *   │ cưa cắt   │ │ ┄┄ lối đi bộ ┄┄      │ │ ┄┄ lối đi bộ ┄┄     │ │         │
 *   │           │ │ D1 ▢ ▢ ▢ ▢ ▢ ▢       │ │ D1 ▢ ▢ ▢ ▢ ▢        │ │         │
 *   └───────────┘ └──────── cửa ─────────┘ └──────── cửa ───────┘ └─────────┘
 *  ⇄ Dock ════ lối xe nâng: → phôi đi vào (A, B)   ← thành phẩm đi ra (D, C) ════
 *   ┌ QC · đóng ┐ ┌──────── cửa ─────────┐ ┌──────── cửa ───────┐ ┌ Ba via  ┐
 *   │ gói · xuất│ │ D1 ▢ ▢ ▢ ▢ ▢ ▢ ▢     │ │ D1 ▢ ▢ ▢ ▢ ▢ ▢      │ │ làm sạch│
 *   │           │ │ ┄┄ lối đi bộ ┄┄      │ │ ┄┄ lối đi bộ ┄┄     │ │         │
 *   │           │ │ D2 ▢ ▢ ▢ ▢ ▢ ▢ ▢     │ │ D2 ▢ ▢ ▢ ▢ ▢ ▢      │ │         │
 *   └───────────┘ └─ Khu C · Gia công tinh ┘ └─ Khu D · TT gia công ┘ └─────────┘
 *
 * Quy ước vị trí (khớp machines.layout_bay / layout_slot, migration V008):
 *   - Dãy 1 luôn là dãy sát lối đi chính; dãy số lớn hơn nằm sâu vào trong, sát tường hậu.
 *   - Vị trí trong dãy đếm từ đầu hồi phía dock (bên trái bản vẽ) sang phải.
 * Mã máy: <loại><mã khu><4 số>, ví dụ CNCA0001.
 */
export interface AreaPlan {
  code: string;
  name: string;
  /** Nhóm công nghệ của khu (bố trí theo công nghệ). */
  process: string;
  /** Phía của lối đi chính: north = nằm trên lối đi, south = nằm dưới. */
  side: 'north' | 'south';
  /** Số dãy máy và số vị trí mỗi dãy theo thiết kế. Máy đặt ngoài lưới sẽ nới lưới ra. */
  bays: number;
  slots: number;
}

/** Thứ tự trong mảng = thứ tự từ đầu dock (trái) sang phải trên mỗi phía. */
export const FACTORY_PLAN: AreaPlan[] = [
  { code: 'A', name: 'Khu A', process: 'Tiện CNC', side: 'north', bays: 2, slots: 6 },
  { code: 'B', name: 'Khu B', process: 'Phay CNC', side: 'north', bays: 2, slots: 5 },
  { code: 'C', name: 'Khu C', process: 'Gia công tinh', side: 'south', bays: 2, slots: 7 },
  { code: 'D', name: 'Khu D', process: 'Trung tâm gia công', side: 'south', bays: 2, slots: 6 },
];

/** Khu phụ trợ không có máy giám sát — chỉ để định hướng trên mặt bằng. */
export interface SupportZone {
  label: string;
  detail: string;
  side: 'north' | 'south';
  end: 'west' | 'east';
}

export const SUPPORT_ZONES: SupportZone[] = [
  { label: 'Nhận hàng', detail: 'KCS đầu vào · kho phôi · cưa cắt', side: 'north', end: 'west' },
  { label: 'Phòng dụng cụ', detail: 'Dao cụ · đồ gá · bảo trì', side: 'north', end: 'east' },
  { label: 'Xuất hàng', detail: 'QC · phòng đo · đóng gói', side: 'south', end: 'west' },
  { label: 'Làm sạch', detail: 'Ba via · rửa chi tiết', side: 'south', end: 'east' },
];

/** Thứ tự công đoạn theo luồng chữ U (hiển thị trên lối đi chính). */
export const MATERIAL_FLOW = ['Nhận hàng', 'Khu A', 'Khu B', 'Khu D', 'Khu C', 'Xuất hàng'];

export const LAYOUT_NOTE = 'Bố trí mẫu tham khảo (luồng chữ U, nhóm máy theo công nghệ) — chưa theo bản vẽ thật của nhà máy.';

export const DEFAULT_MACHINE_KIND = 'CNC';

export const planOf = (areaName: string) => FACTORY_PLAN.find(p => p.name === areaName);

export interface AreaGrid {
  plan: AreaPlan;
  /** Dãy theo thứ tự vẽ từ trên xuống. Khu phía bắc vẽ dãy sâu nhất trước để dãy 1 nằm sát lối đi chính. */
  rows: { bay: number; cells: (Machine | null)[] }[];
  slots: number;
  /** Máy chưa có vị trí, hoặc trùng ô với máy khác. */
  unplaced: Machine[];
  machineCount: number;
}

export function buildAreaGrid(plan: AreaPlan, machines: Machine[]): AreaGrid {
  const inArea = machines.filter(m => m.area === plan.name);
  const bays = Math.max(plan.bays, ...inArea.map(m => m.bay ?? 0));
  const slots = Math.max(plan.slots, ...inArea.map(m => m.slot ?? 0));
  const cells: (Machine | null)[][] = Array.from({ length: bays }, () => Array<Machine | null>(slots).fill(null));
  const unplaced: Machine[] = [];
  for (const m of inArea) {
    if (m.bay && m.slot && cells[m.bay - 1][m.slot - 1] === null) cells[m.bay - 1][m.slot - 1] = m;
    else unplaced.push(m);
  }
  const order = Array.from({ length: bays }, (_, i) => i + 1);
  if (plan.side === 'north') order.reverse();
  return { plan, rows: order.map(bay => ({ bay, cells: cells[bay - 1] })), slots, unplaced, machineCount: inArea.length };
}

export const positionLabel = (m: Pick<Machine, 'bay' | 'slot'>) =>
  m.bay && m.slot ? `Dãy ${m.bay} · Vị trí ${m.slot}` : 'Chưa xếp vị trí';

/** Số thứ tự 4 chữ số cuối mã — nhãn ngắn trên sơ đồ tổng (khu đã rõ từ khung bao quanh). */
export const machineSeq = (code: string) => (/\d{4}$/.test(code) ? code.slice(-4) : code);

/** Xem trước mã sẽ được cấp; số thứ tự thật do backend quyết định. */
export const machineCodePattern = (kind: string, areaCode: string) => `${kind}${areaCode}`;

/** Loại máy = phần đứng trước mã khu: CNCA0004 (khu A) -> CNC. Khớp AdminController.machineKind. */
export function machineKindOf(code: string, areaCode: string) {
  const head = code.slice(0, -4);
  return head.endsWith(areaCode) && head.length > areaCode.length ? head.slice(0, -areaCode.length) : DEFAULT_MACHINE_KIND;
}
