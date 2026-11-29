import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OriginBadge } from './OriginBadge';
import { PriorityBadge } from './PriorityBadge';
import { StatusBadge } from './StatusBadge';

// Bậc 2 — component: badge lấy nhãn & tone từ lib/status, không nhận màu thủ công.
describe('StatusBadge', () => {
  it('renders the Vietnamese label for a status code', () => {
    render(<StatusBadge status="pending" />);
    expect(screen.getByText('Đang chờ tiếp nhận')).toBeInTheDocument();
  });

  it('allows overriding the label but keeps the tone of the status', () => {
    const { container } = render(<StatusBadge status="closed" label="Xong" />);
    expect(screen.getByText('Xong')).toBeInTheDocument();
    expect(container.innerHTML).toBe(render(<StatusBadge status="closed" />).container.innerHTML.replace('Đã đóng', 'Xong'));
  });
});

describe('PriorityBadge', () => {
  it('hides normal priority unless asked', () => {
    const { container } = render(<PriorityBadge priority={2} />);
    expect(container).toBeEmptyDOMElement();
    render(<PriorityBadge priority={2} showNormal />);
    expect(screen.getByText('Thường')).toBeInTheDocument();
  });

  it('shows urgent and low priorities', () => {
    render(<><PriorityBadge priority={1} /><PriorityBadge priority={3} /></>);
    expect(screen.getByText('Khẩn')).toBeInTheDocument();
    expect(screen.getByText('Thấp')).toBeInTheDocument();
  });
});

describe('OriginBadge', () => {
  it('marks LLM content as AI-written and names the model in the hint', () => {
    render(<OriginBadge origin="LLM" model="qwen3.5:9b" />);
    const badge = screen.getByText('AI soạn');
    expect(badge).toHaveAttribute('title', expect.stringContaining('qwen3.5:9b'));
    expect(badge).toHaveAttribute('title', expect.stringContaining('có thể sai'));
  });

  it('labels verbatim and fixed content without the AI label', () => {
    render(<><OriginBadge origin="HANDBOOK" /><OriginBadge origin="TEMPLATE" /><OriginBadge origin="SYSTEM" /></>);
    expect(screen.getByText('Nguyên văn sổ tay')).toBeInTheDocument();
    expect(screen.getByText('Checklist chuẩn')).toBeInTheDocument();
    expect(screen.getByText('Hệ thống')).toBeInTheDocument();
    expect(screen.queryByText('AI soạn')).not.toBeInTheDocument();
  });
});
