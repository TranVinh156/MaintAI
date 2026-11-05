export const AREAS = ['Khu A', 'Khu B', 'Khu C', 'Khu D'] as const;
/** Mã khu (backend) ↔ tên hiển thị. */
export const AREA_OPTIONS = [
  { code: 'A', name: 'Khu A' }, { code: 'B', name: 'Khu B' }, { code: 'C', name: 'Khu C' }, { code: 'D', name: 'Khu D' },
] as const;
export const areaCodeOf = (name: string) => AREA_OPTIONS.find(a => a.name === name)?.code ?? name;
export const areaNameOf = (code: string) => AREA_OPTIONS.find(a => a.code === code)?.name ?? code;
export const ALL_AREAS = 'Tất cả khu';
export const DEFAULT_AREA = 'Khu A';

/** Bộ lọc trạng thái cảnh báo trên trang Cảnh báo / Lịch sử. */
export const ALERT_FILTERS = ['Tất cả', 'Đang chờ tiếp nhận', 'Đã đóng', 'Cảnh báo sai'] as const;
export const HISTORY_FILTERS = ['Tất cả', 'Đã đóng', 'Cảnh báo sai', 'Đã chuyển cấp'] as const;

/** Mục checklist ảo đại diện cho "yêu cầu bổ sung" của trưởng ca trong checklist của kỹ thuật viên. */
export const ADDITIONAL_INSTRUCTION_ID = 'additional-instruction';

/** Breakpoint khớp với Tailwind `max-lg` / `max-xl` dùng trong JS (matchMedia). */
export const COMPACT_TABLE_QUERY = '(max-width: 1100px)';
