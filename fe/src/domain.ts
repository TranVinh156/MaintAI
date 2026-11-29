export type Role = 'supervisor' | 'technician';
// degraded: dữ liệu lỗi / dự phòng bằng luật; no-data: trong ca mà không nhận dữ liệu (FR-08: không hiện màu xanh)
export type MachineStatus = 'active' | 'abnormal' | 'off-hours' | 'degraded' | 'no-data';
export type AlertStatus = 'new' | 'pending' | 'acknowledged' | 'closed' | 'false-alarm' | 'escalated';

export interface SensorValues {
  airTemperature: number;
  processTemperature: number;
  rotationalSpeed: number;
  torque: number;
  toolWear: number;
}

export interface Machine {
  /** Mã máy = loại + khu + số thứ tự, ví dụ CNCA0001. */
  id: string;
  area: string;
  /** Dãy máy trên mặt bằng khu (1 = dãy sát lối đi chính); null = chưa xếp vị trí. */
  bay: number | null;
  /** Vị trí trong dãy, đếm từ đầu hồi phía dock nhập/xuất. */
  slot: number | null;
  status: MachineStatus;
  riskScore: number | null;
  prediction: 'Bình thường' | 'Hỏng hóc' | 'Chưa có dự đoán';
  failureType?: 'TWF' | 'HDF' | 'PWF' | 'OSF';
  sensor: SensorValues;
  modelVersion: string;
  receivedAt: string;
}

export interface Alert {
  id: string;
  machineId: string;
  area: string;
  detectedAt: string;
  status: AlertStatus;
  riskScore: number | null;
  failureType?: string;
  causeFactors: string[];
  assignedArea?: string;
  note?: string;
}

export type WorkOrderStatus = 'Chờ tiếp nhận' | 'Đang xử lý' | 'Đã hoàn tất' | 'Cảnh báo sai' | 'Đã huỷ';
export type Priority = 1 | 2 | 3;
export type Criticality = 'A' | 'B' | 'C';

export interface WorkOrder {
  id: string;
  /** null với công việc tạo thủ công hoặc sinh từ kế hoạch PM. */
  alertId: string | null;
  machineId: string;
  area: string;
  title: string;
  status: WorkOrderStatus;
  checklist: { id: string; label: string; completed: boolean }[];
  additionalInstructions?: string;
  result?: string;
  createdAt: string;
  // Phân hệ quản lý (backend V005/V006). Tuỳ chọn để dữ liệu mẫu cũ vẫn hợp lệ.
  origin?: 'ALERT' | 'PM' | 'MANUAL';
  assignee?: string | null;
  /** Có giá trị khi "Chờ tiếp nhận" = giao đích danh, chỉ người này tiếp nhận được. */
  assigneeId?: number | null;
  priority?: Priority;
  dueAtIso?: string | null;
  acceptedAtIso?: string | null;
  createdAtIso?: string;
  completedAtIso?: string | null;
  areaCode?: string;
  machineName?: string | null;
  machineCriticality?: Criticality;
  createdBy?: string;
  pmDueOn?: string | null;
  requiredSkills?: SkillRef[];
}

// ---------------------------------------------------------------- phân hệ quản lý

export type BackendRole = 'technician' | 'shift_lead' | 'production_manager' | 'ml_engineer' | 'admin';

export interface SkillRef { code: string; name: string; isSafetyCert: boolean }

export interface UserSkill extends SkillRef {
  certifiedOn: string;
  expiresOn: string | null;
  valid: boolean;
  expiringSoon: boolean;
}

export interface Skill extends SkillRef {
  failureType: string | null;
  validityMonths: number | null;
  retired: boolean;
  validHolders: number;
}

export interface StaffUser {
  id: number;
  username: string | null;
  fullName: string;
  role: BackendRole;
  roleName: string;
  areaCode: string | null;
  area: string | null;
  phone: string | null;
  email: string | null;
  employeeCode: string | null;
  jobTitle: string | null;
  isActive: boolean;
  createdAt: string;
  hasPassword: boolean;
  openWorkOrders: number;
  skills: UserSkill[];
}

export interface StaffInput {
  username?: string | null;
  fullName: string;
  role: BackendRole;
  areaCode?: string | null;
  phone?: string | null;
  password?: string | null;
  employeeCode?: string | null;
  email?: string | null;
  jobTitle?: string | null;
}

export interface SkillGrant { code: string; certifiedOn: string; expiresOn: string | null }

export interface Area { id: number; code: string; name: string; machineCount: number }

export interface AdminMachine {
  id: number;
  code: string;
  areaCode: string;
  area: string;
  machineType: 'L' | 'M' | 'H';
  commissionedOn: string | null;
  decommissionedOn: string | null;
  /** Mã trạng thái backend: NORMAL | WATCH | AT_RISK | DEGRADED | UNKNOWN | STALE. */
  status: string;
  statusChangedAt: string;
  name: string | null;
  manufacturer: string | null;
  model: string | null;
  serialNo: string | null;
  locationNote: string | null;
  notes: string | null;
  criticality: Criticality;
  bay: number | null;
  slot: number | null;
  openAlerts: number;
  openWorkOrders: number;
}

export interface MachineInput {
  /** Loại máy — tiền tố mã (CNC). Chỉ dùng khi tạo; số thứ tự do backend cấp. */
  kind?: string;
  areaCode: string;
  machineType: 'L' | 'M' | 'H';
  commissionedOn?: string | null;
  name?: string;
  manufacturer?: string;
  model?: string;
  serialNo?: string;
  locationNote?: string;
  notes?: string;
  criticality: Criticality;
  /** null khi tạo = chưa xếp vị trí. Khi sửa gửi 0/0 để bỏ vị trí. */
  bay?: number | null;
  slot?: number | null;
}

export interface PmPlan {
  id: number;
  machineId: string;
  templateCode: string;
  title: string;
  intervalDays: number;
  startsOn: string;
  nextDueOn: string | null;
  retiredAt: string | null;
}

export interface MachineProfile extends AdminMachine {
  workOrders: { id: string; title: string; status: string; origin: string; priority: Priority; createdAt: string; completedAt: string | null; assignee: string | null }[];
  alerts: { id: string; kind: string; status: string; failureType: string | null; openedAt: string; peakRisk: number | null }[];
  pmPlans: PmPlan[];
  statusHistory: { from: string | null; to: string; reason: string; at: string }[];
}

export interface ChecklistTemplate {
  id: number;
  code: string;
  title: string;
  failureType: string | null;
  items: { id: number; ordinal: number; label: string }[];
  requiredSkills: SkillRef[];
}

export interface ShiftDefinition { id: number; code: string; name: string; startTime: string; endTime: string; retired: boolean }

export type ShiftStatus = 'PLANNED' | 'ACTIVE' | 'ENDED';

export interface ShiftMember { userId: number; name: string; role: 'LEAD' | 'TECH'; employeeCode: string | null; absent: boolean }

export interface HandoverItem { type: 'alert' | 'work_order'; id: string; machine: string; status: string; label: string }

export interface Handover {
  note: string;
  openItems: HandoverItem[];
  createdAt: string;
  handedBy: string;
  receivedBy: string | null;
}

export interface Shift {
  id: number;
  areaCode: string;
  area: string;
  date: string;
  shiftCode: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  startsAt: string;
  endsAt: string;
  status: ShiftStatus;
  handedOver: boolean;
  members: ShiftMember[];
  handover?: Handover | null;
}

export interface CurrentShift {
  areaCode: string;
  area: string;
  shift: Omit<Shift, 'members'> | null;
  onDuty: { userId: number; name: string; role: 'LEAD' | 'TECH' }[];
  openAlerts: number;
  openWorkOrders: number;
  nextShift: { date: string; shiftName: string; startsAt: string } | null;
}

export type AbsenceReason = 'LEAVE' | 'SICK' | 'TRAINING' | 'OTHER';

export interface Absence {
  id: number;
  userId: number;
  name: string;
  areaCode: string | null;
  area: string | null;
  startsOn: string;
  endsOn: string;
  reason: AbsenceReason;
  note: string | null;
  createdBy: string;
}

export interface Candidate {
  userId: number;
  name: string;
  areaCode: string | null;
  area: string | null;
  sameArea: boolean;
  onDuty: boolean;
  absentToday: boolean;
  /** Chứng chỉ bắt buộc còn thiếu / hết hạn. Khác rỗng => DB chặn giao đích danh và tiếp nhận. */
  missing: string[];
  matchesFailureType: boolean;
  openWorkOrders: number;
  qualified: boolean;
}

export interface CandidateList { requiredSkills: { code: string; name: string }[]; candidates: Candidate[] }

export interface WorkOrderEvent {
  type: 'CREATED' | 'ASSIGNED' | 'STATUS';
  from: string | null;
  to: string;
  fromLabel: string | null;
  toLabel: string;
  area: string;
  assignee: string | null;
  actor: string;
  note: string | null;
  at: string;
}

export interface LaborEntry { id: number; user: string; startedAt: string; endedAt: string; minutes: number; note: string | null }

export interface PartUsage { partId: number; sku: string; name: string; unit: string; quantity: number; actor: string; note: string | null; createdAt: string }

export interface SparePart { id: number; sku: string; name: string; unit: string; minStock: number; onHand: number; belowMin: boolean }

export interface CreateWorkOrderInput {
  machineId: string;
  title: string;
  instructions?: string;
  priority: Priority;
  dueAt?: string | null;
  areaCode?: string;
  assigneeId?: number | null;
  templateCode?: string | null;
  items?: string[];
}

export interface ShiftReportRow {
  shiftId: number;
  date: string;
  areaCode: string;
  area: string;
  shiftCode: string;
  shiftName: string;
  startsAt: string;
  endsAt: string;
  lead: string | null;
  technicians: number;
  alertsOpened: number;
  workOrdersCreated: number;
  workOrdersClosed: number;
  mttaMinutes: number | null;
  mttrMinutes: number | null;
  laborMinutes: number;
  handedOver: boolean;
}

export interface ShiftReport {
  totals: { alertsOpened: number; workOrdersCreated: number; workOrdersClosed: number; overdueOpen: number; mttaMinutes: number | null; mttrMinutes: number | null };
  shifts: ShiftReportRow[];
}

export interface MaintenanceReference {
  id: string;
  documentTitle: string;
  section: string;
  page: string;
  excerpt: string;
  sourceLabel: string;
  version: string;
  keyPoints: string[];
  recommendationTitle: string;
  /** Nguồn gốc nội dung của khuyến nghị liên quan (null nếu đoạn không gắn với khuyến nghị nào). */
  recommendationOrigin?: ContentOrigin | null;
  isSample?: boolean;
}

/**
 * Ai viết nội dung khuyến nghị:
 * LLM = mô hình ngôn ngữ soạn (đã qua Guard, có thể sai) · HANDBOOK = nguyên văn sổ tay / quy định an toàn ·
 * TEMPLATE = checklist chuẩn · SYSTEM = câu cố định do hệ thống chèn.
 */
export type ContentOrigin = 'LLM' | 'HANDBOOK' | 'TEMPLATE' | 'SYSTEM';

export interface MaintenanceRecommendation {
  id: string;
  title: string;
  body: string;
  referenceId: string;
  origin: ContentOrigin;
}

/**
 * "Tình trạng thiết bị" của brief: số đo của bản ghi đã mở cảnh báo và kết quả mô hình. Hệ thống dựng từ dữ liệu,
 * không qua LLM (nội dung LLM dùng chung cho nhiều máy; số đo là của riêng cảnh báo này).
 */
export interface EquipmentStatus {
  alertId: string;
  machineId: string;
  machineType?: string | null;
  failureTypeCode?: string | null;
  failureTypeName?: string | null;
  /** ML = mô hình chấm; RULE = luật kỹ thuật (mô hình không dùng được lúc đó). */
  source: 'ML' | 'RULE';
  /** % nguy cơ của bản ghi mở cảnh báo; null khi chấm bằng luật. */
  riskScore: number | null;
  modelVersion?: string | null;
  readingAt: string;
  dataQuality?: 'VALID' | 'SUSPECT' | 'INVALID' | null;
  /** 5 cảm biến gốc, giá trị đã định dạng kiểu Việt ("309,8"). */
  readings: { label: string; value: string; unit?: string | null; riskFactor: boolean }[];
  /** Tối đa 3 yếu tố làm tăng nguy cơ theo SHAP, đã định dạng ("Độ mòn dụng cụ: 208 phút"). */
  riskFactors: string[];
  /** Loại hỏng mà luật kỹ thuật báo cho bản ghi này ("HDF · Tản nhiệt"). */
  ruleHits: string[];
  hitCount?: number | null;
}

/** Trạng thái job brief (briefs.status). NONE = cảnh báo chưa có brief. */
export type BriefStatus = 'NONE' | 'PENDING' | 'GENERATING' | 'READY' | 'INSUFFICIENT_EVIDENCE' | 'FALLBACK' | 'ERROR';

export interface MaintenanceBriefPayload {
  recommendations: MaintenanceRecommendation[];
  references: MaintenanceReference[];
  /** Mô hình đã soạn các mục origin = LLM (vd. "qwen3.5:9b"). */
  llmModel?: string | null;
  /** Không có khi chạy bằng dữ liệu mẫu (không có API). */
  status?: BriefStatus;
  /** GENERATED = LLM soạn và qua Guard; STATIC_FALLBACK = checklist chuẩn của nhà máy. */
  kind?: 'GENERATED' | 'STATIC_FALLBACK' | null;
  /** Tóm tắt do LLM viết, đã qua Guard. */
  summary?: string | null;
  /** Vì sao chỉ có checklist chuẩn (INSUFFICIENT_EVIDENCE / FALLBACK), viết cho KTV. */
  fallbackReason?: string | null;
  /** null với công việc không gắn cảnh báo nguy cơ hỏng. */
  equipmentStatus?: EquipmentStatus | null;
  /** Server quyết định: chỉ khi tạo lại có thể cho kết quả khác (ERROR / FALLBACK / chưa có brief, không có lần soạn đang chạy). */
  canRegenerate?: boolean;
  /** Lần soạn mới hơn nội dung đang hiển thị: đang chạy (PENDING / GENERATING) hoặc vừa lỗi (ERROR). */
  regeneration?: { status: BriefStatus; error?: string | null } | null;
}
