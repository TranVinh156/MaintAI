/** Định dạng ngày giờ theo giờ xưởng (trình duyệt đặt ở Việt Nam) và các tiện ích ngày cho lịch ca. */

const pad = (n: number) => String(n).padStart(2, '0');

/** '2026-11-04' (ngày địa phương, không lệch múi giờ như toISOString). */
export const toDateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const parseDateKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (key: string, days: number) => {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
};

/** Thứ Hai của tuần chứa ngày `key`. */
export const weekStart = (key: string) => {
  const d = parseDateKey(key);
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return toDateKey(d);
};

export const today = () => toDateKey(new Date());

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** 'T2 03/11' */
export const formatDayShort = (key: string) => {
  const d = parseDateKey(key);
  return `${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};

/** '03/11/2026' */
export const formatDate = (key: string | null | undefined) => {
  if (!key) return '—';
  const d = parseDateKey(key.slice(0, 10));
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** '14:20 03/11' từ chuỗi ISO. */
export const formatDateTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};

/** 95 -> '1 giờ 35 phút'. */
export const formatMinutes = (minutes: number | null | undefined) => {
  if (minutes === null || minutes === undefined) return '—';
  if (minutes < 60) return `${minutes} phút`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} giờ ${m} phút` : `${h} giờ`;
};

/** Giá trị cho <input type="datetime-local"> từ ISO, và ngược lại. */
export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${toDateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);
