import { AlertTriangle, Info } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { BriefStatus } from '@/domain';
import { briefNotice } from '@/lib/status';

/**
 * Báo cho KTV vì sao trang chỉ có checklist chuẩn thay vì hướng dẫn do AI soạn. Yêu cầu 2.3: không đủ bằng chứng
 * thì hệ thống phải thông báo và chuyển sang kiểm tra thủ công. Không hiển thị gì với các trạng thái khác.
 */
export function BriefNotice({ status, reason }: { status?: BriefStatus; reason?: string | null }) {
  const notice = status ? briefNotice[status] : undefined;
  if (!notice) return null;
  return (
    <Alert variant={notice.variant} role="status">
      {notice.variant === 'warning' ? <AlertTriangle aria-hidden /> : <Info aria-hidden />}
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>
        <p>{notice.body}</p>
        {reason && <p className="text-[13px]">Lý do: {reason}</p>}
      </AlertDescription>
    </Alert>
  );
}
