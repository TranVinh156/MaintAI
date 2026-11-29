import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RegenerateBrief } from './RegenerateBrief';

// Bậc 2 — component: nút "Tạo lại hướng dẫn" chỉ hiện khi server cho phép, và không cho gửi chồng yêu cầu.
describe('RegenerateBrief', () => {
  it('sends one request when the server allows regenerating', async () => {
    const onRegenerate = vi.fn();
    render(<RegenerateBrief canRegenerate busy={false} onRegenerate={onRegenerate} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Tạo lại hướng dẫn' }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it('disables the button while the request is being sent', () => {
    render(<RegenerateBrief canRegenerate busy onRegenerate={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Đang gửi yêu cầu…' })).toBeDisabled();
  });

  it('shows progress instead of a button while a regeneration is running', () => {
    render(<RegenerateBrief canRegenerate={false} regeneration={{ status: 'GENERATING' }} busy={false} onRegenerate={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Đang soạn lại hướng dẫn. Trang tự cập nhật khi xong.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('reports a failed regeneration and lets the technician try again', () => {
    render(<RegenerateBrief canRegenerate regeneration={{ status: 'ERROR', error: 'LLM lỗi' }} busy={false} onRegenerate={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Lần tạo lại gần nhất không thành công.');
    expect(screen.getByRole('button', { name: 'Tạo lại hướng dẫn' })).toBeEnabled();
  });

  it('renders nothing when regenerating would not change the result', () => {
    // READY trúng cache, INSUFFICIENT_EVIDENCE cho cùng độ phủ: server trả canRegenerate = false.
    const { container } = render(<RegenerateBrief canRegenerate={false} busy={false} onRegenerate={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
