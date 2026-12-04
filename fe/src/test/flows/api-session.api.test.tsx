import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Alert } from '@/domain';
import { FakeEventSource } from '@/test/fake-event-source';
import { API, http, HttpResponse, server, setupMswServer } from '@/test/msw';
import { renderApp } from '@/test/render';

// Bậc 3 — tích hợp FE ↔ API giả (MSW): đăng nhập thật qua HTTP, tải dữ liệu, SSE làm mới, hiển thị lỗi máy chủ.
setupMswServer();

const alert = (id: string, status: Alert['status'] = 'new'): Alert => ({
  id, machineId: 'CNCA0004', area: 'Khu A', detectedAt: '14:20', status, riskScore: 87,
  failureType: 'TWF · Mòn dụng cụ', causeFactors: ['Độ mòn dụng cụ: 208 phút'],
});

function supervisorApi(alerts: () => Alert[]) {
  server.use(
    http.post(`${API}/api/auth/supervisor/login`, async ({ request }) => {
      const { password } = await request.json() as { password: string };
      return password === 'maintai123'
        ? HttpResponse.json({ accessToken: 'tok-sup', user: { name: 'Trưởng ca A', role: 'shift_lead' } })
        : HttpResponse.json({ detail: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, { status: 401 });
    }),
    http.get(`${API}/api/alerts`, ({ request }) =>
      request.headers.get('authorization') === 'Bearer tok-sup'
        ? HttpResponse.json(alerts())
        : HttpResponse.json({ detail: 'Cần đăng nhập.' }, { status: 401 })),
    http.get(`${API}/api/staff/me`, () => HttpResponse.json({ id: 10, fullName: 'Trưởng ca A' })),
  );
}

async function login(user: ReturnType<typeof renderApp>['user'], password = 'maintai123') {
  await user.type(screen.getByLabelText('Tên đăng nhập'), 'truongca.a');
  await user.type(screen.getByLabelText('Mật khẩu'), password);
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
}

describe('API session', () => {
  it('shows the server message on wrong password and stays on login', async () => {
    supervisorApi(() => []);
    const { user } = renderApp();
    await login(user, 'sai');
    expect(await screen.findByRole('alert')).toHaveTextContent('Tên đăng nhập hoặc mật khẩu không đúng.');
    expect(screen.getByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
  });

  it('loads alerts with the issued token and opens one SSE stream with it', async () => {
    supervisorApi(() => [alert('CB-0100')]);
    const { user } = renderApp();
    await login(user);
    await user.click(await screen.findByRole('button', { name: /^Cảnh báo/ }));
    expect(await screen.findByText('CB-0100')).toBeInTheDocument();
    expect(FakeEventSource.instances.filter(s => !s.closed)).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe(`${API}/api/events/stream?access_token=tok-sup`);
  });

  it('refreshes data when the backend pushes an SSE event', async () => {
    let current = [alert('CB-0100')];
    supervisorApi(() => current);
    const { user } = renderApp();
    await login(user);
    await user.click(await screen.findByRole('button', { name: /^Cảnh báo/ }));
    await screen.findByText('CB-0100');

    current = [alert('CB-0101'), alert('CB-0100', 'pending')];
    FakeEventSource.emit('alert.updated', { alertId: 'CB-0101' });
    expect(await screen.findByText('CB-0101', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('shows a new alert from the hot path without waiting for the refresh debounce', async () => {
    let current = [alert('CB-0100')];
    supervisorApi(() => current);
    const { user } = renderApp();
    await login(user);
    await user.click(await screen.findByRole('button', { name: /^Cảnh báo/ }));
    await screen.findByText('CB-0100');

    current = [alert('CB-0102'), alert('CB-0100')];
    FakeEventSource.emit('reading.ingested', { machineId: 'CNCA0004', alertId: 'CB-0102', alertIsNew: true });
    // < REFRESH_DEBOUNCE_MS (800 ms): chỉ qua được khi FE tải lại ngay, không chờ gom sự kiện
    expect(await screen.findByText('CB-0102', {}, { timeout: 500 })).toBeInTheDocument();
  });

  it('shows a banner when operational data fails to load', async () => {
    supervisorApi(() => []);
    server.use(http.get(`${API}/api/machines`, () => HttpResponse.json({ detail: 'Lỗi cơ sở dữ liệu.' }, { status: 500 })));
    const { user } = renderApp();
    await login(user);
    expect(await screen.findByText('Không thể tải dữ liệu từ máy chủ.')).toBeInTheDocument();
    expect(screen.getByText('Lỗi cơ sở dữ liệu.')).toBeInTheDocument();
  });

  it('closes the SSE stream on logout', async () => {
    supervisorApi(() => []);
    const { user } = renderApp();
    await login(user);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Đăng xuất/ }));
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });
});
