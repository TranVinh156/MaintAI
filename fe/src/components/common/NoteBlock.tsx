import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface NoteBlockProps {
  title: string;
  children: ReactNode;
  /** plain: nền trắng (đặt trong Card). card: nền paper (đặt trên nền trắng). */
  surface?: 'plain' | 'card';
  className?: string;
}

/** Khối ghi chú nhỏ có tiêu đề (yêu cầu bổ sung, khuyến nghị liên quan…). */
export function NoteBlock({ title, children, surface = 'plain', className }: NoteBlockProps) {
  return (
    <div className={cn('grid gap-1.5 rounded-md border px-3.5 py-3', surface === 'plain' ? 'bg-background' : 'bg-card', className)}>
      <strong className="text-xs font-semibold">{title}</strong>
      <div className="text-[13px] leading-normal break-words whitespace-pre-wrap text-foreground/75">{children}</div>
    </div>
  );
}
