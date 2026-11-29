import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EquipmentStatus } from '@/domain';
import { EquipmentStatusCard } from './EquipmentStatusCard';

// Bậc 2 — component. Yêu cầu 2.3: tóm tắt trạng thái thiết bị và tín hiệu cảm biến liên quan, giải thích ý nghĩa
// cảnh báo, và không kết luận nguyên nhân chỉ từ risk score.
const readings: EquipmentStatus['readings'] = [
  { label: 'Nhiệt độ khí', value: '298,9', unit: 'K', riskFactor: false },
  { label: 'Tốc độ quay', value: '1455', unit: 'vòng/phút', riskFactor: false },
  { label: 'Độ mòn dụng cụ', value: '208', unit: 'phút', riskFactor: true },
];
const ml: EquipmentStatus = {
  alertId: 'CB-0004', machineId: 'CNCA0004', failureTypeCode: 'TWF', failureTypeName: 'Mòn dụng cụ', source: 'ML',
  riskScore: 87, modelVersion: 'AI4I-ML v1.0', readingAt: '14:20', dataQuality: 'VALID', readings,
  riskFactors: ['Độ mòn dụng cụ: 208 phút'], ruleHits: [], hitCount: 3,
};

describe('EquipmentStatusCard', () => {
  it('explains an ML alert with its risk and readings, without claiming a cause', () => {
    render(<EquipmentStatusCard status={ml} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Tình trạng thiết bị' })).toBeInTheDocument();
    expect(screen.getByText(/Mô hình ML ước lượng nguy cơ hỏng loại “Mòn dụng cụ” ở mức 87%, từ bản ghi cảm biến lúc 14:20/))
      .toHaveTextContent('chưa phải kết luận nguyên nhân');
    const toolWear = screen.getByText('Độ mòn dụng cụ').closest('div')!;
    expect(within(toolWear).getByText('208 phút')).toBeInTheDocument();
    expect(within(toolWear).getByText('Yếu tố rủi ro')).toBeInTheDocument();
    expect(within(screen.getByText('Tốc độ quay').closest('div')!).queryByText('Yếu tố rủi ro')).toBeNull();
    expect(screen.getByText('Nguồn: Mô hình AI4I-ML v1.0 · bản ghi lúc 14:20 · cảnh báo lặp 3 lần')).toBeInTheDocument();
    // Số liệu hệ thống, không phải nội dung AI soạn.
    expect(screen.queryByText('AI soạn')).toBeNull();
  });

  it('describes a rule-based alert without inventing a risk percentage', () => {
    render(<EquipmentStatusCard status={{
      ...ml, source: 'RULE', riskScore: null, modelVersion: 'Rule Engine', riskFactors: [],
      ruleHits: ['TWF · Mòn dụng cụ'], hitCount: 1, dataQuality: 'SUSPECT',
    }} />);
    expect(screen.getByText(/^Luật kỹ thuật phát hiện điều kiện vận hành ứng với nguy cơ hỏng loại “Mòn dụng cụ”/)).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText('Luật kỹ thuật báo: TWF · Mòn dụng cụ')).toBeInTheDocument();
    expect(screen.getByText(/bị đánh dấu nghi ngờ/)).toBeInTheDocument();
    expect(screen.getByText('Nguồn: Rule Engine · bản ghi lúc 14:20')).toBeInTheDocument();
  });
});
