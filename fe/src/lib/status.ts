import type {
  AbsenceReason, Alert, AlertStatus, BackendRole, ContentOrigin, Criticality, MachineStatus, Priority, ShiftStatus, UserSkill,
  WorkOrder, WorkOrderStatus,
} from '@/domain';

/**
 * Nguồn sự thật duy nhất cho nhãn & tone của mọi trạng thái nghiệp vụ.
 * UI không tự quyết màu theo trạng thái — luôn đi qua `statusTone` / `<StatusBadge>`.
 */
export type StatusTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';
export type AnyStatus = AlertStatus | WorkOrder['status'] | MachineStatus;

export const machineStatusLabel: Record<MachineStatus, string> = {
  active: 'Đang hoạt động',
  abnormal: 'Bất thường',
  'off-hours': 'Ngoài giờ làm việc',
  degraded: 'Dữ liệu không tin cậy',
  'no-data': 'Mất dữ liệu',
};

const alertStatusLabel: Record<AlertStatus, string> = {
  new: 'Chưa tiếp nhận',
  pending: 'Đang chờ tiếp nhận',
  acknowledged: 'Đang xử lý',
  closed: 'Đã đóng',
  'false-alarm': 'Cảnh báo sai',
  escalated: 'Đã chuyển cấp',
};

const toneByStatus: Record<AnyStatus, StatusTone> = {
  // Thiết bị
  active: 'success',
  abnormal: 'danger',
  'off-hours': 'neutral',
  degraded: 'warning',
  'no-data': 'danger',
  // Cảnh báo
  new: 'danger',
  pending: 'warning',
  escalated: 'warning',
  acknowledged: 'info',
  closed: 'success',
  'false-alarm': 'neutral',
  // Công việc
  'Chờ tiếp nhận': 'warning',
  'Đang xử lý': 'info',
  'Đã hoàn tất': 'success',
  'Cảnh báo sai': 'neutral',
  'Đã huỷ': 'neutral',
};

const isMachineStatus = (status: AnyStatus): status is MachineStatus => status in machineStatusLabel;
const isAlertStatus = (status: AnyStatus): status is AlertStatus => status in alertStatusLabel;

export const statusTone = (status: AnyStatus): StatusTone => toneByStatus[status];

export const statusLabel = (status: AnyStatus): string => {
  if (isMachineStatus(status)) return machineStatusLabel[status];
  if (isAlertStatus(status)) return alertStatusLabel[status];
  return status; // trạng thái công việc đã là tiếng Việt
};

// ---------------------------------------------------------------- phân hệ quản lý

export const priorityLabel: Record<Priority, string> = { 1: 'Khẩn', 2: 'Thường', 3: 'Thấp' };
export const priorityTone: Record<Priority, StatusTone> = { 1: 'danger', 2: 'info', 3: 'neutral' };

export const criticalityLabel: Record<Criticality, string> = { A: 'Hạng A · trọng yếu', B: 'Hạng B', C: 'Hạng C' };
export const criticalityTone: Record<Criticality, StatusTone> = { A: 'danger', B: 'info', C: 'neutral' };

export const roleLabel: Record<BackendRole, string> = {
  technician: 'Kỹ thuật viên',
  shift_lead: 'Trưởng ca',
  production_manager: 'Quản lý sản xuất',
  ml_engineer: 'Kỹ sư ML',
  admin: 'Quản trị hệ thống',
};

export const absenceReasonLabel: Record<AbsenceReason, string> = {
  LEAVE: 'Nghỉ phép', SICK: 'Nghỉ ốm', TRAINING: 'Đào tạo', OTHER: 'Lý do khác',
};

/** Trạng thái máy theo mã backend (trang quản trị máy) -> nhãn + tone. */
export const backendMachineStatus: Record<string, { label: string; tone: StatusTone }> = {
  NORMAL: { label: 'Bình thường', tone: 'success' },
  WATCH: { label: 'Theo dõi', tone: 'warning' },
  AT_RISK: { label: 'Nguy cơ hỏng', tone: 'danger' },
  DEGRADED: { label: 'Dữ liệu không tin cậy', tone: 'warning' },
  UNKNOWN: { label: 'Chưa có dữ liệu', tone: 'neutral' },
  STALE: { label: 'Mất dữ liệu', tone: 'danger' },
};

/** Mã trạng thái công việc của backend -> nhãn FE (hồ sơ máy, lịch sử). */
export const workOrderCodeLabel: Record<string, WorkOrderStatus> = {
  PENDING_ACCEPT: 'Chờ tiếp nhận', IN_PROGRESS: 'Đang xử lý', DONE: 'Đã hoàn tất', FALSE_ALARM: 'Cảnh báo sai', CANCELLED: 'Đã huỷ',
};

export const originLabel: Record<NonNullable<WorkOrder['origin']>, string> = {
  ALERT: 'Từ cảnh báo', PM: 'Bảo trì định kỳ', MANUAL: 'Tạo thủ công',
};

/** Ai viết nội dung khuyến nghị bảo trì. Chỉ LLM là nội dung do AI sinh; còn lại là văn bản có sẵn. */
export const contentOrigin: Record<ContentOrigin, { label: string; tone: StatusTone; hint: string }> = {
  LLM: {
    label: 'AI soạn', tone: 'info',
    hint: 'Do mô hình ngôn ngữ soạn từ đoạn sổ tay được trích và đã qua Guard kiểm tra, nhưng vẫn có thể sai. Mở mục sổ tay để đối chiếu.',
  },
  HANDBOOK: { label: 'Nguyên văn sổ tay', tone: 'success', hint: 'Chép nguyên văn từ sổ tay / quy định an toàn, không qua AI.' },
  TEMPLATE: { label: 'Checklist chuẩn', tone: 'neutral', hint: 'Bước trong checklist chuẩn của nhà máy, không qua AI.' },
  SYSTEM: { label: 'Hệ thống', tone: 'neutral', hint: 'Câu cố định do hệ thống chèn, không qua AI.' },
};

export const OPEN_WORK_ORDER: WorkOrderStatus[] = ['Chờ tiếp nhận', 'Đang xử lý'];

export const shiftStatusLabel:Record<ShiftStatus, { label: string; tone: StatusTone }> = {
  PLANNED: { label: 'Sắp tới', tone: 'neutral' },
  ACTIVE: { label: 'Đang diễn ra', tone: 'success' },
  ENDED: { label: 'Đã kết thúc', tone: 'neutral' },
};

/** Chứng chỉ: hết hạn (đỏ) · sắp hết hạn trong 30 ngày (vàng) · còn hạn (xanh) · kỹ năng thường (trung tính). */
export const skillTone = (skill: Pick<UserSkill, 'isSafetyCert' | 'valid' | 'expiringSoon'>): StatusTone =>
  !skill.valid ? 'danger' : skill.expiringSoon ? 'warning' : skill.isSafetyCert ? 'success' : 'neutral';

export const isOverdue = (order: Pick<WorkOrder, 'dueAtIso' | 'status'>) =>
  Boolean(order.dueAtIso) && ['Chờ tiếp nhận', 'Đang xử lý'].includes(order.status) && new Date(order.dueAtIso!).getTime() < Date.now();

export const isDisconnected =(alert: Pick<Alert, 'failureType'>) => alert.failureType === 'Mất kết nối';
export const alertPredictionLabel = (alert: Pick<Alert, 'failureType'>) => (isDisconnected(alert) ? 'Mất kết nối' : 'Hỏng hóc');
export const formatRisk = (score: number | null) => (score === null ? '—' : `${score}%`);
