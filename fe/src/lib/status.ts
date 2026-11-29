import type {
  AbsenceReason, Alert, AlertStatus, BackendRole, BriefStatus, ContentOrigin, Criticality, EquipmentStatus, MachineStatus,
  Priority, ShiftStatus, UserSkill, WorkOrder, WorkOrderStatus,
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

/**
 * Banner trên trang hướng dẫn khi brief chỉ có checklist chuẩn. Yêu cầu 2.3: không đủ bằng chứng thì hệ thống phải
 * thông báo và chuyển sang kiểm tra thủ công. Lý do cụ thể lấy từ `fallbackReason` của API.
 */
export const briefNotice: Partial<Record<BriefStatus, { title: string; body: string; variant: 'warning' | 'default' }>> = {
  INSUFFICIENT_EVIDENCE: {
    title: 'Chưa đủ bằng chứng trong sổ tay',
    body: 'Sổ tay chưa có đoạn đủ liên quan tới cảnh báo này, nên hệ thống không dùng AI soạn hướng dẫn. Hãy kiểm tra thủ công theo checklist chuẩn và quy định an toàn bên dưới.',
    variant: 'warning',
  },
  FALLBACK: {
    title: 'Đang dùng checklist chuẩn',
    body: 'Trợ lý AI chưa soạn được hướng dẫn cho cảnh báo này. Làm theo checklist chuẩn và quy định an toàn bên dưới.',
    variant: 'default',
  },
};

/**
 * Ý nghĩa cảnh báo trong "Tình trạng thiết bị", viết từ số liệu của hệ thống (không qua LLM). Yêu cầu 2.3: không được
 * kết luận nguyên nhân chỉ từ risk score, nên câu luôn nói rõ đây là dấu hiệu cần kiểm tra tại máy.
 */
export function alertMeaning(e: EquipmentStatus): string {
  const risk = e.failureTypeName ? `nguy cơ hỏng loại “${e.failureTypeName}”` : 'nguy cơ hỏng';
  const basis = e.source === 'ML' && e.riskScore !== null
    ? `Mô hình ML ước lượng ${risk} ở mức ${formatRisk(e.riskScore)}`
    : `Luật kỹ thuật phát hiện điều kiện vận hành ứng với ${risk}`;
  return `${basis}, từ bản ghi cảm biến lúc ${e.readingAt}. Đây là dấu hiệu từ dữ liệu, chưa phải kết luận nguyên nhân: cần kiểm tra tại máy.`;
}

/** Lưu ý khi bản ghi mở cảnh báo không sạch (data contract). */
export const readingQualityNote: Partial<Record<NonNullable<EquipmentStatus['dataQuality']>, string>> = {
  SUSPECT: 'Bản ghi này bị đánh dấu nghi ngờ ở bước kiểm tra dữ liệu. Đối chiếu số đo với đồng hồ tại máy.',
};

/** Trang hướng dẫn khi chưa có mục nào để hiển thị, theo trạng thái brief. */
export const briefEmptyState: Partial<Record<BriefStatus, { title: string; body: string }>> = {
  PENDING: { title: 'Đang soạn hướng dẫn', body: 'Trợ lý AI đang soạn hướng dẫn từ sổ tay. Trang tự cập nhật khi xong.' },
  GENERATING: { title: 'Đang soạn hướng dẫn', body: 'Trợ lý AI đang soạn hướng dẫn từ sổ tay. Trang tự cập nhật khi xong.' },
  ERROR: {
    title: 'Chưa soạn được hướng dẫn',
    body: 'Hệ thống chưa soạn được hướng dẫn cho cảnh báo này. Bấm Tạo lại hướng dẫn để thử lại, trong lúc đó làm theo checklist của công việc.',
  },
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
