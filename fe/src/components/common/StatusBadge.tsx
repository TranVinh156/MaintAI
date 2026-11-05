import { Badge } from '@/components/ui/badge';
import { statusLabel, statusTone, type AnyStatus } from '@/lib/status';

interface StatusBadgeProps {
  status: AnyStatus;
  /** Ghi đè nhãn mặc định (hiếm khi cần). */
  label?: string;
  className?: string;
}

/** Badge trạng thái thiết bị / cảnh báo / công việc. Tone lấy từ lib/status — không truyền màu thủ công. */
export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  return <Badge variant={statusTone(status)} className={className}>{label ?? statusLabel(status)}</Badge>;
}
