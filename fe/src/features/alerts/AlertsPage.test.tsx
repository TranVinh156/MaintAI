import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { initialAlerts } from '@/mocks/demo-data';
import { renderInWorkspace } from '@/test/render';
import { AlertsPage } from './AlertsPage';

// Bậc 2 — component: trang Cảnh báo với dữ liệu mẫu — bộ lọc trạng thái, tìm kiếm, hiển thị điểm rủi ro.
const rows = () => screen.getAllByRole('row').slice(1); // bỏ hàng tiêu đề
const ids = () => rows().map(r => within(r).getAllByRole('cell')[0].textContent);

describe('AlertsPage', () => {
  it('lists every alert with counts per filter', () => {
    renderInWorkspace(<AlertsPage />);
    expect(rows()).toHaveLength(initialAlerts.length);
    const pending = initialAlerts.filter(a => a.status === 'pending' || a.status === 'escalated').length;
    expect(screen.getByRole('radio', { name: new RegExp(`Đang chờ tiếp nhận\\s*${pending}`) })).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const { user } = renderInWorkspace(<AlertsPage />);
    await user.click(screen.getByRole('radio', { name: /Đã đóng/ }));
    expect(ids()).toEqual(initialAlerts.filter(a => a.status === 'closed').map(a => a.id));
  });

  it('searches by machine code', async () => {
    const { user } = renderInWorkspace(<AlertsPage />);
    await user.type(screen.getByPlaceholderText('Tìm mã máy hoặc cảnh báo'), 'cncb0003');
    expect(ids()).toEqual(['CB-0018']);
  });

  it('shows an empty state when nothing matches', async () => {
    const { user } = renderInWorkspace(<AlertsPage />);
    await user.type(screen.getByPlaceholderText('Tìm mã máy hoặc cảnh báo'), 'không-có-máy-này');
    expect(screen.getByText('Không có cảnh báo phù hợp')).toBeInTheDocument();
  });

  it('renders disconnection without a risk score', () => {
    renderInWorkspace(<AlertsPage />);
    const row = rows().find(r => within(r).queryByText('CB-0018'))!;
    expect(within(row).getByText('Mất kết nối')).toBeInTheDocument();
    expect(within(row).getByText('—')).toBeInTheDocument();
  });
});
