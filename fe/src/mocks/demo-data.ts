import { AREAS } from '@/lib/constants';
import { DEFAULT_MACHINE_KIND, FACTORY_PLAN } from '@/lib/factory-layout';
import type { Alert, Machine, MaintenanceBriefPayload, MaintenanceRecommendation, MaintenanceReference, WorkOrder } from '@/domain';

/** Dữ liệu mẫu cho chế độ xem thử (khi chưa cấu hình VITE_API_BASE_URL). */

export const checklistLabels = [
  'Đối chiếu tình trạng dụng cụ cắt.',
  'Ghi nhận độ mòn và dấu hiệu bất thường.',
  'So sánh mô-men xoắn và tốc độ quay.',
  'Lưu kết quả quan sát vào cảnh báo.',
];

const maintenanceRecommendations: MaintenanceRecommendation[] = [
  { id: 'rec-1', title: 'Kiểm tra độ mòn dụng cụ cắt', body: 'Đối chiếu mép cắt và ghi nhận mức độ mòn trước khi vận hành lại.', referenceId: 'ref-tool-wear', origin: 'LLM' },
  { id: 'rec-2', title: 'Kiểm tra mô-men xoắn', body: 'So sánh mô-men đo được với ngưỡng vận hành của máy.', referenceId: 'ref-torque', origin: 'LLM' },
  { id: 'rec-3', title: 'Xác nhận thông số sau xử lý', body: 'Chạy thử có kiểm soát và ghi lại nhiệt độ cùng tốc độ quay.', referenceId: 'ref-post-service', origin: 'LLM' },
];

export const referenceExamples: Record<string, MaintenanceReference> = {
  'rec-1': {
    id: 'ref-tool-wear',
    documentTitle: 'Sổ tay bảo trì máy CNC',
    section: 'Mục 4.2 · Kiểm tra độ mòn dụng cụ',
    page: '18',
    excerpt: 'Ghi nhận chỉ số độ mòn dụng cụ và tình trạng mép cắt. Đối chiếu kết quả với giới hạn kỹ thuật áp dụng cho đúng model máy; lưu lại quan sát trong phiếu công việc.',
    sourceLabel: 'Trích từ sổ tay bảo trì',
    version: 'Bản mẫu 1.0',
    keyPoints: ['Ghi lại chỉ số độ mòn hiển thị của máy.', 'Mô tả dấu hiệu quan sát được trên dụng cụ.', 'Đối chiếu giới hạn theo tài liệu của model máy.'],
    recommendationTitle: 'Kiểm tra độ mòn dụng cụ cắt',
    recommendationOrigin: 'LLM',
    isSample: true,
  },
  'rec-2': {
    id: 'ref-torque',
    documentTitle: 'Sổ tay bảo trì máy CNC',
    section: 'Mục 5.1 · Theo dõi mô-men xoắn',
    page: '22',
    excerpt: 'Ghi nhận mô-men xoắn cùng tốc độ quay tại thời điểm kiểm tra. So sánh với dải vận hành được phê duyệt cho thiết bị và đính kèm kết quả đo vào phiếu công việc.',
    sourceLabel: 'Trích từ sổ tay bảo trì',
    version: 'Bản mẫu 1.0',
    keyPoints: ['Ghi nhận mô-men và tốc độ quay cùng thời điểm.', 'Dùng ngưỡng của đúng model máy.', 'Lưu kết quả đo để đối chiếu sau bảo trì.'],
    recommendationTitle: 'Kiểm tra mô-men xoắn',
    recommendationOrigin: 'LLM',
    isSample: true,
  },
  'rec-3': {
    id: 'ref-post-service',
    documentTitle: 'Sổ tay bảo trì máy CNC',
    section: 'Mục 7.3 · Ghi nhận sau bảo trì',
    page: '31',
    excerpt: 'Sau khi hoàn tất kiểm tra, ghi lại các thông số vận hành được yêu cầu trong quy trình của nhà máy. Đối chiếu với dải chấp nhận của thiết bị và lưu kết quả vào hồ sơ bảo trì.',
    sourceLabel: 'Trích từ sổ tay bảo trì',
    version: 'Bản mẫu 1.0',
    keyPoints: ['Ghi thông số theo biểu mẫu bảo trì hiện hành.', 'Ghi rõ kết quả đạt hoặc chưa đạt theo giới hạn thiết bị.', 'Lưu nhận xét cùng hồ sơ công việc.'],
    recommendationTitle: 'Xác nhận thông số sau xử lý',
    recommendationOrigin: 'LLM',
    isSample: true,
  },
};

export const initialMaintenanceBrief: MaintenanceBriefPayload = {
  recommendations: maintenanceRecommendations,
  references: Object.values(referenceExamples),
  // Khớp cảnh báo mẫu CB-0004 (công việc CV-0021): cùng điểm nguy cơ và yếu tố rủi ro.
  equipmentStatus: {
    alertId: 'CB-0004',
    machineId: 'CNCA0004',
    machineType: 'L',
    failureTypeCode: 'TWF',
    failureTypeName: 'Mòn dụng cụ',
    source: 'ML',
    riskScore: 87,
    modelVersion: 'AI4I-ML v1.0',
    readingAt: '14:20',
    dataQuality: 'VALID',
    readings: [
      { label: 'Nhiệt độ khí', value: '298,9', unit: 'K', riskFactor: false },
      { label: 'Nhiệt độ quy trình', value: '309,8', unit: 'K', riskFactor: false },
      { label: 'Tốc độ quay', value: '1455', unit: 'vòng/phút', riskFactor: true },
      { label: 'Mô-men xoắn', value: '41,3', unit: 'Nm', riskFactor: true },
      { label: 'Độ mòn dụng cụ', value: '208', unit: 'phút', riskFactor: true },
    ],
    riskFactors: ['Độ mòn dụng cụ: 208 phút', 'Mô-men xoắn: 41,3 Nm', 'Tốc độ quay: 1455 vòng/phút'],
    ruleHits: ['TWF · Mòn dụng cụ'],
    hitCount: 1,
  },
};

// Số thứ tự toàn xưởng (để giữ kịch bản cũ); mã máy hiển thị đánh số lại theo từng khu: 4 -> CNCA0004, 18 -> CNCB0003.
const ABNORMAL_MACHINES = [4, 7, 18, 19, 34, 49];
const ABNORMAL_RISK = [87, 64, 82, 76, 68, 72];
const OFF_MACHINES = [12, 25, 43, 44, 55, 56];

const makeMachines = (): Machine[] => {
  const machineNumbers = [
    Array.from({ length: 12 }, (_, i) => i + 1),
    Array.from({ length: 10 }, (_, i) => i + 16),
    Array.from({ length: 14 }, (_, i) => i + 31),
    Array.from({ length: 11 }, (_, i) => i + 46),
  ];
  return AREAS.flatMap((area, ai) =>
    machineNumbers[ai].map((number, j): Machine => {
      const abnormal = ABNORMAL_MACHINES.includes(number);
      const off = OFF_MACHINES.includes(number);
      const plan = FACTORY_PLAN[ai];
      return {
        id: `${DEFAULT_MACHINE_KIND}${plan.code}${String(j + 1).padStart(4, '0')}`,
        area,
        bay: Math.floor(j / plan.slots) + 1,
        slot: (j % plan.slots) + 1,
        status: abnormal ? 'abnormal' : off ? 'off-hours' : 'active',
        riskScore: abnormal ? ABNORMAL_RISK[ABNORMAL_MACHINES.indexOf(number)] : off ? null : 12,
        prediction: abnormal ? 'Hỏng hóc' : off ? 'Chưa có dự đoán' : 'Bình thường',
        failureType: abnormal ? (number === 4 || number === 7 ? 'TWF' : number === 18 ? 'HDF' : number === 34 ? 'PWF' : 'OSF') : undefined,
        sensor: {
          airTemperature: 298.8 + (j % 4) * 0.2,
          processTemperature: 308.9 + (j % 3) * 0.1,
          rotationalSpeed: 1455 + (j % 5) * 34,
          torque: 41.3 - (j % 3) * 2.1,
          toolWear: abnormal ? 208 : 21 + j * 7,
        },
        modelVersion: 'AI4I-ML v1.0',
        receivedAt: '14:20',
      };
    }),
  );
};

export const initialMachines = makeMachines();
export const defaultChecklist = checklistLabels.map((label, i) => ({ id: `check-${i + 1}`, label }));

export const initialAlerts: Alert[] = [
  { id: 'CB-0004', machineId: 'CNCA0004', area: 'Khu A', detectedAt: '14:20', status: 'pending', assignedArea: 'Khu A', riskScore: 87, failureType: 'TWF · Mòn dụng cụ', causeFactors: ['Độ mòn dụng cụ: 208 phút', 'Mô-men xoắn: 41,3 Nm', 'Tốc độ quay: 1455 vòng/phút'] },
  { id: 'CB-0018', machineId: 'CNCB0003', area: 'Khu B', detectedAt: '14:18', status: 'new', riskScore: null, failureType: 'Mất kết nối', causeFactors: ['Không nhận dữ liệu cảm biến trong ca làm việc'] },
  { id: 'CB-0019', machineId: 'CNCB0004', area: 'Khu B', detectedAt: '14:16', status: 'pending', riskScore: 76, failureType: 'HDF · Tản nhiệt', causeFactors: ['Nhiệt độ khí: 299,4 K', 'Nhiệt độ quy trình: 309,2 K', 'Mô-men xoắn: 28,7 Nm'], assignedArea: 'Khu B' },
  { id: 'CB-0034', machineId: 'CNCC0004', area: 'Khu C', detectedAt: '14:12', status: 'new', riskScore: 68, failureType: 'PWF · Công suất', causeFactors: ['Tốc độ quay: 1380 vòng/phút', 'Mô-men xoắn: 48,1 Nm', 'Nhiệt độ quy trình: 309,5 K'] },
  { id: 'CB-0049', machineId: 'CNCD0004', area: 'Khu D', detectedAt: '14:08', status: 'pending', riskScore: 72, failureType: 'OSF · Quá ứng suất', causeFactors: ['Độ mòn dụng cụ: 196 phút', 'Mô-men xoắn: 46,2 Nm', 'Tốc độ quay: 1492 vòng/phút'], assignedArea: 'Khu D' },
  { id: 'CB-0007', machineId: 'CNCA0007', area: 'Khu A', detectedAt: '14:03', status: 'closed', riskScore: 64, failureType: 'TWF · Mòn dụng cụ', causeFactors: ['Độ mòn dụng cụ: 174 phút', 'Tốc độ quay: 1430 vòng/phút', 'Mô-men xoắn: 34,1 Nm'] },
];

export const initialWork: WorkOrder[] = [
  {
    id: 'CV-0021',
    alertId: 'CB-0004',
    machineId: 'CNCA0004',
    area: 'Khu A',
    title: 'Kiểm tra tình trạng dụng cụ CNCA0004',
    status: 'Chờ tiếp nhận',
    checklist: checklistLabels.map((label, i) => ({ id: `check-${i + 1}`, label, completed: i < 2 })),
    createdAt: '14:20',
  },
];
