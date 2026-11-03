export type Role = 'supervisor' | 'technician';
export type MachineStatus = 'active' | 'abnormal' | 'off-hours';
export type AlertStatus = 'new' | 'pending' | 'acknowledged' | 'closed' | 'false-alarm' | 'escalated';

export interface SensorValues {
  airTemperature: number;
  processTemperature: number;
  rotationalSpeed: number;
  torque: number;
  toolWear: number;
}

export interface Machine {
  id: string;
  area: string;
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

export interface WorkOrder {
  id: string;
  alertId: string;
  machineId: string;
  area: string;
  title: string;
  status: 'Chờ tiếp nhận' | 'Đang xử lý' | 'Đã hoàn tất' | 'Cảnh báo sai';
  checklist: { id: string; label: string; completed: boolean }[];
  additionalInstructions?: string;
  result?: string;
  createdAt: string;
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
  isSample?: boolean;
}

export interface MaintenanceRecommendation {
  id: string;
  title: string;
  body: string;
  referenceId: string;
}

export interface MaintenanceBriefPayload {
  recommendations: MaintenanceRecommendation[];
  references: MaintenanceReference[];
}
