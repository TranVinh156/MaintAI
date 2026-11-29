import type {
  Absence, AbsenceReason, AdminMachine, Alert, Area, CandidateList, ChecklistTemplate, CreateWorkOrderInput, CurrentShift,
  LaborEntry, Machine, MachineInput, MachineProfile, MaintenanceBriefPayload, PartUsage, Priority, Shift, ShiftDefinition,
  ShiftReport, Skill, SkillGrant, SparePart, StaffInput, StaffUser, WorkOrder, WorkOrderEvent, BackendRole,
} from './domain';

// "/" = cùng origin (FE được Nginx phục vụ chung với /api); "http://host:port" = backend ở origin khác.
const rawBase = import.meta.env.VITE_API_BASE_URL?.trim();
const baseUrl = rawBase ? rawBase.replace(/\/$/, '') : '';
let accessToken: string | null = null;

export const apiConfigured = Boolean(rawBase);
export const setAccessToken = (token: string | null) => { accessToken = token; };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!apiConfigured) throw new Error('Chưa cấu hình VITE_API_BASE_URL.');
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Yêu cầu thất bại (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  getMachines: () => request<Machine[]>('/api/machines'),
  getAlerts: () => request<Alert[]>('/api/alerts'),
  getWorkOrders: () => request<WorkOrder[]>('/api/work-orders'),
  getAlertChecklist: (alertId: string) =>
    request<{ templateCode: string; title: string; items: { id: string; label: string }[] }>(`/api/alerts/${alertId}/checklist`),
  // EventSource không gửi được header Authorization: backend chỉ nhận ?access_token= ở đúng route này.
  eventsUrl: () => `${baseUrl}/api/events/stream?access_token=${encodeURIComponent(accessToken ?? '')}`,
  getMaintenanceBrief: (workOrderId: string) => request<MaintenanceBriefPayload>(`/api/work-orders/${workOrderId}/maintenance-brief`),
  /** Nút "Tạo lại hướng dẫn": 202 + job mới, 409 khi đang soạn hoặc tạo lại vô ích. */
  regenerateMaintenanceBrief: (workOrderId: string) =>
    request<{ briefId: number; status: string }>(`/api/work-orders/${workOrderId}/maintenance-brief`, { method: 'POST' }),
  loginSupervisor: (username: string, password: string) =>
    request<{ accessToken: string; user: { name: string; role: BackendRole } }>('/api/auth/supervisor/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  requestTechnicianOtp: (phone: string) =>
    request<void>('/api/auth/technician/otp', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyTechnicianOtp: (phone: string, code: string) =>
    request<{ accessToken: string; user: { name: string; area: string; role: BackendRole } }>('/api/auth/technician/verify', { method: 'POST', body: JSON.stringify({ phone, code }) }),
  acknowledgeWork: (id: string) => request<WorkOrder>(`/api/work-orders/${id}/acknowledge`, { method: 'POST' }),
  completeWork: (id: string, payload: { result: string; completedChecklist: string[] }) =>
    request<WorkOrder>(`/api/work-orders/${id}/complete`, { method: 'POST', body: JSON.stringify(payload) }),
  markFalseAlert: (id: string, reason: string) =>
    request<void>(`/api/work-orders/${id}/false-alert`, { method: 'POST', body: JSON.stringify({ reason }) }),
  sendRecommendationFeedback: (workOrderId: string, items: { recommendationId: string; decision: 'accepted' | 'rejected' | null; note: string }[]) =>
    request<void>(`/api/work-orders/${workOrderId}/recommendation-feedback`, { method: 'POST', body: JSON.stringify({ items }) }),
  /** assigneeId null = giao theo khu; có giá trị = giao đích danh (backend chặn nếu thiếu chứng chỉ). */
  assignArea: (alertId: string, area: string, title: string, checklistIds: string[], additionalInstructions: string,
    assigneeId: number | null = null, priority: Priority = 2) =>
    request<WorkOrder>(`/api/alerts/${alertId}/assign`, { method: 'POST', body: JSON.stringify({ area, title, checklistIds, additionalInstructions, assigneeId, priority }) }),
  escalateAlert: (alertId: string, note: string) =>
    request<void>(`/api/alerts/${alertId}/escalate`, { method: 'POST', body: JSON.stringify({ note }) }),
  getCandidates: (area: string, skills: string[]) =>
    request<CandidateList>(`/api/candidates${query({ area, skills: skills.join(',') })}`),
  getAlertCandidates: (alertId: string, area?: string) =>
    request<CandidateList>(`/api/alerts/${alertId}/candidates${query({ area })}`),

  // ---- công việc (quản lý)
  getWorkOrder: (code: string) => request<WorkOrder>(`/api/work-orders/${code}`),
  createWorkOrder: (input: CreateWorkOrderInput) => request<WorkOrder>('/api/work-orders', json('POST', input)),
  updateWorkOrder: (code: string, patch: { title?: string; instructions?: string; priority?: Priority; dueAt?: string | null; clearDueAt?: boolean }) =>
    request<WorkOrder>(`/api/work-orders/${code}`, json('PATCH', patch)),
  reassignWorkOrder: (code: string, body: { areaCode?: string | null; assigneeId: number | null; note?: string }) =>
    request<WorkOrder>(`/api/work-orders/${code}/reassign`, json('POST', body)),
  cancelWorkOrder: (code: string, reason: string) => request<WorkOrder>(`/api/work-orders/${code}/cancel`, json('POST', { reason })),
  getWorkOrderCandidates: (code: string, area?: string) =>
    request<CandidateList>(`/api/work-orders/${code}/candidates${query({ area })}`),
  getWorkOrderEvents: (code: string) => request<WorkOrderEvent[]>(`/api/work-orders/${code}/events`),
  getWorkOrderLabor: (code: string) => request<{ entries: LaborEntry[]; totalMinutes: number }>(`/api/work-orders/${code}/labor`),
  addWorkOrderLabor: (code: string, body: { startedAt: string; endedAt: string; note?: string }) =>
    request<{ entries: LaborEntry[]; totalMinutes: number }>(`/api/work-orders/${code}/labor`, json('POST', body)),
  getWorkOrderParts: (code: string) => request<PartUsage[]>(`/api/work-orders/${code}/parts`),
  getSpareParts: () => request<SparePart[]>('/api/spare-parts'),
  issueSparePart: (partId: number, workOrderId: string, quantity: number, note?: string) =>
    request<SparePart>(`/api/spare-parts/${partId}/movements`, json('POST', { reason: 'ISSUE', quantity, workOrderId, note })),
  getChecklistTemplates: () => request<ChecklistTemplate[]>('/api/checklist-templates'),
  generatePm: () => request<{ created: string[] }>('/api/pm-plans/generate', json('POST', {})),

  // ---- máy
  getAreas: () => request<Area[]>('/api/areas'),
  getAdminMachines: (includeDecommissioned = false) => request<AdminMachine[]>(`/api/admin/machines${query({ includeDecommissioned })}`),
  getMachineProfile: (code: string) => request<MachineProfile>(`/api/admin/machines/${code}`),
  createMachine: (input: MachineInput) => request<AdminMachine>('/api/admin/machines', json('POST', input)),
  updateMachine: (code: string, input: Partial<MachineInput>) => request<AdminMachine>(`/api/admin/machines/${code}`, json('PUT', input)),
  decommissionMachine: (code: string) => request<AdminMachine>(`/api/admin/machines/${code}`, { method: 'DELETE' }),

  // ---- nhân viên, kỹ năng
  getStaff: () => request<StaffUser[]>('/api/admin/users'),
  getMyProfile: () => request<StaffUser>('/api/staff/me'),
  createStaff: (input: StaffInput) => request<StaffUser>('/api/admin/users', json('POST', input)),
  updateStaff: (id: number, input: StaffInput) => request<StaffUser>(`/api/admin/users/${id}`, json('PUT', input)),
  setStaffActive: (id: number, active: boolean) => request<StaffUser>(`/api/admin/users/${id}/${active ? 'enable' : 'disable'}`, json('POST', {})),
  setStaffSkills: (id: number, skills: SkillGrant[]) => request<StaffUser>(`/api/admin/users/${id}/skills`, json('PUT', { skills })),
  getSkills: () => request<Skill[]>('/api/skills'),

  // ---- ca trực, nghỉ phép
  getShiftDefinitions: () => request<ShiftDefinition[]>('/api/shift-definitions'),
  getShifts: (from: string, to: string, area?: string) => request<Shift[]>(`/api/shifts${query({ from, to, area })}`),
  getShift: (id: number) => request<Shift>(`/api/shifts/${id}`),
  getMyShifts: (from: string, to: string) =>
    request<{ shifts: Shift[]; absences: Pick<Absence, 'id' | 'startsOn' | 'endsOn' | 'reason' | 'note'>[] }>(`/api/shifts/mine${query({ from, to })}`),
  getCurrentShifts: () => request<CurrentShift[]>('/api/shifts/current'),
  createShift: (body: { areaCode: string; date: string; shiftCode: string; leadId: number | null; techIds: number[] }) =>
    request<Shift>('/api/shifts', json('POST', body)),
  setShiftMembers: (id: number, body: { leadId: number | null; techIds: number[] }) =>
    request<Shift>(`/api/shifts/${id}/members`, json('PUT', body)),
  deleteShift: (id: number) => request<void>(`/api/shifts/${id}`, { method: 'DELETE' }),
  copyWeek: (body: { areaCode?: string; fromWeekStart: string; toWeekStart: string }) =>
    request<{ createdShifts: number; copiedMembers: number; skipped: string[] }>('/api/shifts/copy-week', json('POST', body)),
  handoverShift: (id: number, body: { note: string; receivedById: number | null }) =>
    request<Shift>(`/api/shifts/${id}/handover`, json('POST', body)),
  getAbsences: (from: string, to: string) => request<Absence[]>(`/api/absences${query({ from, to })}`),
  createAbsence: (body: { userId: number; startsOn: string; endsOn: string; reason: AbsenceReason; note?: string }) =>
    request<{ id: number; removedFromShifts: number }>('/api/absences', json('POST', body)),
  deleteAbsence: (id: number) => request<void>(`/api/absences/${id}`, { method: 'DELETE' }),

  // ---- báo cáo
  getShiftReport: (from: string, to: string, area?: string) => request<ShiftReport>(`/api/reports/shifts${query({ from, to, area })}`),
};

function json(method: string, body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}

function query(params: Record<string, string | number | boolean | undefined | null>) {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : '';
}
