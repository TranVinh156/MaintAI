import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '@/App';
import { WorkspaceProvider } from '@/app/workspace';

/** Render một trang/component cần `useWorkspace()` (state mặc định = dữ liệu mẫu khi không có API). */
export function renderInWorkspace(ui: ReactElement, { route = '/' }: { route?: string } = {}) {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[route]}><WorkspaceProvider>{children}</WorkspaceProvider></MemoryRouter>
  );
  return { user: userEvent.setup({ delay: null }), ...render(ui, { wrapper: Wrapper }) };
}

/** Render toàn bộ ứng dụng như main.tsx (dùng cho test luồng — Bậc 3). */
export function renderApp({ route = '/' }: { route?: string } = {}) {
  return { user: userEvent.setup({ delay: null }), ...render(<MemoryRouter initialEntries={[route]}><App /></MemoryRouter>) };
}
