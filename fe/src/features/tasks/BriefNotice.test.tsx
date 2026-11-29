import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BriefNotice } from './BriefNotice';

// Bậc 2 — component. Yêu cầu 2.3: không đủ bằng chứng thì hệ thống phải thông báo và chuyển sang kiểm tra thủ công.
describe('BriefNotice', () => {
  it('tells the technician the handbook lacks evidence, sends them to manual inspection and shows why', () => {
    render(<BriefNotice status="INSUFFICIENT_EVIDENCE" reason="Đoạn sổ tay liên quan nhất chỉ đạt độ phủ 0.12, dưới ngưỡng 0.24 của KB kb-demo-1." />);
    expect(screen.getByRole('status')).toHaveTextContent('Chưa đủ bằng chứng trong sổ tay');
    expect(screen.getByText(/kiểm tra thủ công theo checklist chuẩn/)).toBeInTheDocument();
    expect(screen.getByText(/dưới ngưỡng 0\.24 của KB kb-demo-1/)).toBeInTheDocument();
  });

  it('explains other fallbacks to the standard checklist', () => {
    render(<BriefNotice status="FALLBACK" reason="Trợ lý AI đang tắt." />);
    expect(screen.getByRole('status')).toHaveTextContent('Đang dùng checklist chuẩn');
    expect(screen.getByText('Lý do: Trợ lý AI đang tắt.')).toBeInTheDocument();
  });

  it('stays silent when the brief is AI content or the status is unknown', () => {
    expect(render(<BriefNotice status="READY" />).container).toBeEmptyDOMElement();
    expect(render(<BriefNotice />).container).toBeEmptyDOMElement();
  });
});
