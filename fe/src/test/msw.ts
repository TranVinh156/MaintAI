import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

/** Gốc API trong project "api" của vitest.config.ts. */
export const API = 'http://api.test';

/**
 * Backend giả bằng MSW. Mặc định mọi GET /api/* trả [] để các màn phụ không làm hỏng test; test tự `server.use(...)`
 * cho endpoint nó quan tâm. Request không khớp handler nào => lỗi (bắt được khi FE gọi sai đường dẫn).
 */
export const server = setupServer(
  http.get(`${API}/api/*`, () => HttpResponse.json([])),
);

/** Gọi trong file *.api.test.* để bật/tắt MSW quanh các test. */
export function setupMswServer() {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());
}

export { http, HttpResponse };
