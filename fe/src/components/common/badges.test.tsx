import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
