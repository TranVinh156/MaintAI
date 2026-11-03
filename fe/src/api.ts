import type { Alert, Machine, MaintenanceBriefPayload, WorkOrder } from './domain';

const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '');
let accessToken: string | null = null;

export const apiConfigured = Boolean(baseUrl);
export const setAccessToken = (token: string | null) => { accessToken = token; };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!baseUrl) throw new Error('Chưa cấu hình VITE_API_BASE_URL.');
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) throw new Error(`Yêu cầu thất bại (${response.status}).`);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  getMachines: () => request<Machine[]>('/api/machines'),
  getAlerts: () => request<Alert[]>('/api/alerts'),
  getWorkOrders: () => request<WorkOrder[]>('/api/work-orders'),
  getMaintenanceBrief: (workOrderId: string) => request<MaintenanceBriefPayload>(`/api/work-orders/${workOrderId}/maintenance-brief`),
  loginSupervisor: (username: string, password: string) =>
    request<{ accessToken: string; user: { name: string } }>('/api/auth/supervisor/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  requestTechnicianOtp: (phone: string) =>
    request<void>('/api/auth/technician/otp', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyTechnicianOtp: (phone: string, code: string) =>
    request<{ accessToken: string; user: { name: string; area: string } }>('/api/auth/technician/verify', { method: 'POST', body: JSON.stringify({ phone, code }) }),
  acknowledgeWork: (id: string) => request<WorkOrder>(`/api/work-orders/${id}/acknowledge`, { method: 'POST' }),
  completeWork: (id: string, payload: { result: string; completedChecklist: string[] }) =>
    request<WorkOrder>(`/api/work-orders/${id}/complete`, { method: 'POST', body: JSON.stringify(payload) }),
  markFalseAlert: (id: string, reason: string) =>
    request<void>(`/api/work-orders/${id}/false-alert`, { method: 'POST', body: JSON.stringify({ reason }) }),
  sendRecommendationFeedback: (workOrderId: string, items: { recommendationId: string; decision: 'accepted' | 'rejected' | null; note: string }[]) =>
    request<void>(`/api/work-orders/${workOrderId}/recommendation-feedback`, { method: 'POST', body: JSON.stringify({ items }) }),
  assignArea: (alertId: string, area: string, title: string, checklistIds: string[], additionalInstructions: string) =>
    request<WorkOrder>(`/api/alerts/${alertId}/assign`, { method: 'POST', body: JSON.stringify({ area, title, checklistIds, additionalInstructions }) }),
  escalateAlert: (alertId: string, note: string) =>
    request<void>(`/api/alerts/${alertId}/escalate`, { method: 'POST', body: JSON.stringify({ note }) }),
};
