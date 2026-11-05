import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useWorkspace } from '@/app/workspace';
import { renderInWorkspace } from '@/test/render';
import { LoginPage } from './LoginPage';

// Bậc 2 — component: màn đăng nhập ở chế độ xem thử (không API) — kiểm tra validate và chuyển bước OTP.
function SessionProbe() {
  const { role } = useWorkspace();
  return <output data-testid="role">{role ?? 'none'}</output>;
}

const setup = () => renderInWorkspace(<><LoginPage /><SessionProbe /></>);

describe('LoginPage (demo mode)', () => {
  it('requires username and password for supervisors', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nhập tên đăng nhập và mật khẩu để tiếp tục.');
    expect(screen.getByTestId('role')).toHaveTextContent('none');
  });

  it('logs a supervisor in', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText('Tên đăng nhập'), 'truongca.a');
    await user.type(screen.getByLabelText('Mật khẩu'), 'maintai123');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.getByTestId('role')).toHaveTextContent('supervisor');
  });

  it('validates the technician phone number', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: /Kỹ thuật viên/ }));
    await user.type(screen.getByLabelText('Số điện thoại'), '12ab');
    await user.click(screen.getByRole('button', { name: 'Nhận mã OTP' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nhập số điện thoại hợp lệ.');
  });

  it('walks a technician through OTP and rejects a wrong code', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: /Kỹ thuật viên/ }));
    await user.type(screen.getByLabelText('Số điện thoại'), '0900000001');
    await user.click(screen.getByRole('button', { name: 'Nhận mã OTP' }));
    expect(screen.getByText(/Chế độ xem thử: dùng mã 123456/)).toBeInTheDocument();

    const otp = screen.getByLabelText('Mã xác thực');
    await user.type(otp, '12a34'); // chỉ giữ chữ số
    expect(otp).toHaveValue('1234');
    await user.click(screen.getByRole('button', { name: 'Xác nhận và đăng nhập' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Mã xác thực chưa đúng');

    await user.clear(otp);
    await user.type(otp, '123456');
    await user.click(screen.getByRole('button', { name: 'Xác nhận và đăng nhập' }));
    expect(screen.getByTestId('role')).toHaveTextContent('technician');
  });

  it('lets the technician go back and change the phone number', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: /Kỹ thuật viên/ }));
    await user.type(screen.getByLabelText('Số điện thoại'), '0900000001');
    await user.click(screen.getByRole('button', { name: 'Nhận mã OTP' }));
    await user.click(screen.getByRole('button', { name: 'Đổi số điện thoại' }));
    expect(screen.getByLabelText('Số điện thoại')).toHaveValue('0900000001');
  });
});
