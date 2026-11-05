import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  alertPredictionLabel, formatRisk, isDisconnected, isOverdue, skillTone, statusLabel, statusTone, workOrderCodeLabel,
} from './status';

// Bậc 1 — unit: nguồn sự thật duy nhất cho nhãn & tone trạng thái (UI không tự quyết màu).
describe('statusLabel / statusTone', () => {
  it.each([
    ['active', 'Đang hoạt động', 'success'],
    ['no-data', 'Mất dữ liệu', 'danger'],
    ['new', 'Chưa tiếp nhận', 'danger'],
    ['pending', 'Đang chờ tiếp nhận', 'warning'],
    ['closed', 'Đã đóng', 'success'],
    ['false-alarm', 'Cảnh báo sai', 'neutral'],
    ['Đang xử lý', 'Đang xử lý', 'info'],
    ['Đã huỷ', 'Đã huỷ', 'neutral'],
  ] as const)('%s -> "%s" / %s', (status, label, tone) => {
    expect(statusLabel(status)).toBe(label);
    expect(statusTone(status)).toBe(tone);
  });

  it('maps every backend work-order code to a toned FE status', () => {
    for (const status of Object.values(workOrderCodeLabel)) {
      expect(statusTone(status)).toBeDefined();
    }
  });
});

describe('skillTone', () => {
  it('prioritises expiry over certification', () => {
    expect(skillTone({ valid: false, expiringSoon: true, isSafetyCert: true })).toBe('danger');
    expect(skillTone({ valid: true, expiringSoon: true, isSafetyCert: true })).toBe('warning');
    expect(skillTone({ valid: true, expiringSoon: false, isSafetyCert: true })).toBe('success');
    expect(skillTone({ valid: true, expiringSoon: false, isSafetyCert: false })).toBe('neutral');
  });
});

describe('isOverdue', () => {
  afterEach(() => vi.useRealTimers());

  it('is only overdue while the work order is still open', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-04T10:00:00Z'));
    const past = '2026-11-04T09:00:00Z';
    expect(isOverdue({ dueAtIso: past, status: 'Chờ tiếp nhận' })).toBe(true);
    expect(isOverdue({ dueAtIso: past, status: 'Đang xử lý' })).toBe(true);
    expect(isOverdue({ dueAtIso: past, status: 'Đã hoàn tất' })).toBe(false);
    expect(isOverdue({ dueAtIso: '2026-11-04T11:00:00Z', status: 'Đang xử lý' })).toBe(false);
    expect(isOverdue({ dueAtIso: null, status: 'Đang xử lý' })).toBe(false);
  });
});

describe('alert helpers', () => {
  it('labels disconnection separately from failure prediction', () => {
    expect(isDisconnected({ failureType: 'Mất kết nối' })).toBe(true);
    expect(alertPredictionLabel({ failureType: 'Mất kết nối' })).toBe('Mất kết nối');
    expect(alertPredictionLabel({ failureType: 'TWF · Mòn dụng cụ' })).toBe('Hỏng hóc');
  });

  it('shows a dash when the model gave no risk score (contract: riskScore === null)', () => {
    expect(formatRisk(null)).toBe('—');
    expect(formatRisk(87)).toBe('87%');
    expect(formatRisk(0)).toBe('0%');
  });
});
