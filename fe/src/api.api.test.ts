import { describe, expect, it } from 'vitest';
import { api, apiConfigured, setAccessToken } from '@/api';
import { API, http, HttpResponse, server, setupMswServer } from '@/test/msw';

// Bậc 1 — unit (phía FE của hợp đồng FE↔BE): client HTTP gửi đúng đường dẫn, header, body và hiểu đúng lỗi.
setupMswServer();

describe('api client', () => {
  it('is configured from VITE_API_BASE_URL', () => {
    expect(apiConfigured).toBe(true);
  });

  it('sends bearer token and JSON content type', async () => {
    let seen: Headers | undefined;
    server.use(http.get(`${API}/api/machines`, ({ request }) => {
      seen = request.headers;
      return HttpResponse.json([{ id: 'CNCA0001' }]);
    }));
    setAccessToken('tok-123');
    await expect(api.getMachines()).resolves.toEqual([{ id: 'CNCA0001' }]);
    expect(seen?.get('authorization')).toBe('Bearer tok-123');
    expect(seen?.get('content-type')).toBe('application/json');
    setAccessToken(null);
  });

  it('omits Authorization when logged out', async () => {
    let auth: string | null = 'x';
    server.use(http.get(`${API}/api/alerts`, ({ request }) => {
      auth = request.headers.get('authorization');
      return HttpResponse.json([]);
    }));
    setAccessToken(null);
    await api.getAlerts();
    expect(auth).toBeNull();
  });

  it('surfaces the backend "detail" message on errors', async () => {
    server.use(http.post(`${API}/api/auth/supervisor/login`, () =>
      HttpResponse.json({ detail: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, { status: 401 })));
    await expect(api.loginSupervisor('a', 'b')).rejects.toThrow('Tên đăng nhập hoặc mật khẩu không đúng.');
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    server.use(http.get(`${API}/api/work-orders`, () => new HttpResponse('<html>502</html>', { status: 502 })));
    await expect(api.getWorkOrders()).rejects.toThrow('Yêu cầu thất bại (502).');
  });

  it('resolves 204 responses to undefined', async () => {
    server.use(http.post(`${API}/api/auth/technician/otp`, () => new HttpResponse(null, { status: 204 })));
    await expect(api.requestTechnicianOtp('0900000001')).resolves.toBeUndefined();
  });

  it('posts the assign body expected by OperationsController.AssignBody', async () => {
    let body: unknown;
    server.use(http.post(`${API}/api/alerts/:id/assign`, async ({ request, params }) => {
      body = await request.json();
      return HttpResponse.json({ id: 'CV-0100', alertId: params.id });
    }));
    await api.assignArea('CB-0004', 'Khu A', 'Kiểm tra CNCA0004', ['check-1'], 'Mang găng', 7, 1);
    expect(body).toEqual({
      area: 'Khu A', title: 'Kiểm tra CNCA0004', checklistIds: ['check-1'], additionalInstructions: 'Mang găng', assigneeId: 7, priority: 1,
    });
  });

  it('builds query strings and drops empty parameters', async () => {
    let url = '';
    server.use(http.get(`${API}/api/shifts`, ({ request }) => {
      url = request.url;
      return HttpResponse.json([]);
    }));
    await api.getShifts('2026-11-02', '2026-11-08');
    expect(new URL(url).search).toBe('?from=2026-11-02&to=2026-11-08');
    await api.getShifts('2026-11-02', '2026-11-08', 'A');
    expect(new URL(url).searchParams.get('area')).toBe('A');
  });

  it('puts the SSE token in the query string only for the event stream', () => {
    setAccessToken('a b+c');
    expect(api.eventsUrl()).toBe(`${API}/api/events/stream?access_token=a%20b%2Bc`);
    setAccessToken(null);
  });
});
