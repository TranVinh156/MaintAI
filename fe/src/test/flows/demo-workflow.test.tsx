import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';

// Bậc 3 — tích hợp FE: cả ứng dụng (App + WorkspaceProvider + router + dialog + toast) ở chế độ xem thử.
async function loginSupervisor(user: UserEvent) {
  await user.type(screen.getByLabelText('Tên đăng nhập'), 'truongca.a');
  await user.type(screen.getByLabelText('Mật khẩu'), 'maintai123');
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
}

async function openAlert(user: UserEvent, id: string) {
  await user.click(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('button', { name: /Cảnh báo/ }));
  const row = screen.getAllByRole('row').find(r => within(r).queryByText(id))!;
  await user.click(within(row).getByRole('button', { name: /Xem chi tiết/ }));
  expect(await screen.findByRole('heading', { name: /Chi tiết cảnh báo/ })).toBeInTheDocument();
}

describe('supervisor workflow (demo)', () => {
  it('logs in, assigns a new alert to its area and locks re-assignment', async () => {
    const { user } = renderApp();
    await loginSupervisor(user);
    await openAlert(user, 'CB-0034'); // Khu C, chưa tiếp nhận

    await user.click(screen.getByRole('button', { name: /Xem checklist gợi ý/ }));
    await user.click(await screen.findByRole('button', { name: 'Xác nhận checklist' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Giao việc cho Khu C' }));

    expect(await screen.findByText(/Đã giao việc CV-\d{4} cho Khu C\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đã giao CV-\d{4} cho Khu C/ })).toBeDisabled();
  });

  it('escalates an alert and shows it as escalated', async () => {
    const { user } = renderApp();
    await loginSupervisor(user);
    await openAlert(user, 'CB-0018');

    await user.click(screen.getByRole('button', { name: 'Chuyển cấp cảnh báo' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận chuyển cấp' }));

    expect(await screen.findByText('Đã chuyển cấp. Cảnh báo đang chờ tiếp nhận.')).toBeInTheDocument();
    expect(screen.getByText('Đã chuyển cấp')).toBeInTheDocument();
  });

  it('logs out back to the login screen', async () => {
    const { user } = renderApp();
    await loginSupervisor(user);
    await user.click(screen.getByRole('button', { name: /Đăng xuất/ }));
    expect(screen.getByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
  });
});

describe('technician workflow (demo)', () => {
  it('logs in with OTP and lands on the task list', async () => {
    const { user } = renderApp();
    await user.click(screen.getByRole('tab', { name: /Kỹ thuật viên/ }));
    await user.type(screen.getByLabelText('Số điện thoại'), '0900000001');
    await user.click(screen.getByRole('button', { name: 'Nhận mã OTP' }));
    await user.type(screen.getByLabelText('Mã xác thực'), '123456');
    await user.click(screen.getByRole('button', { name: 'Xác nhận và đăng nhập' }));
    expect(await screen.findByRole('heading', { name: 'Danh sách việc' })).toBeInTheDocument();
  });
});
