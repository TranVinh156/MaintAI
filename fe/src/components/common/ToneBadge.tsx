import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import type { StatusTone } from '@/lib/status';

interface ToneBadgeProps {
  tone: StatusTone;
  children: ReactNode;
  size?: 'default' | 'sm';
  className?: string;
  title?: string;
}

/**
 * Badge theo tone cho các trạng thái của phân hệ quản lý (ca, máy backend, ưu tiên…). Tone luôn lấy từ
 * `lib/status` (priorityTone, criticalityTone, shiftStatusLabel…), không chọn tay trong feature.
 */
export function ToneBadge({ tone, children, size, className, title }: ToneBadgeProps) {
  return <Badge variant={tone} size={size} className={className} title={title}>{children}</Badge>;
}
