import type { ReactNode } from 'react';
import { PlugZap } from 'lucide-react';
import { apiConfigured } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Phân hệ quản lý chỉ chạy với máy chủ thật (không có dữ liệu mẫu trong trình duyệt). */
export function RequiresApi({ children }: { children: ReactNode }) {
  if (apiConfigured) return <>{children}</>;
  return (
    <Alert>
      <PlugZap />
      <AlertTitle>Chức năng này cần kết nối máy chủ.</AlertTitle>
      <AlertDescription>Đặt VITE_API_BASE_URL (xem fe/.env.example) hoặc chạy bằng docker compose để dùng phân hệ quản lý.</AlertDescription>
    </Alert>
  );
}
