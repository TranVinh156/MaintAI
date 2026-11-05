import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Nhãn nhỏ viết hoa phía trên tiêu đề khối. */
export function Eyebrow({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('mb-1.5 block text-[11px] font-semibold tracking-[.07em] text-muted-foreground uppercase', className)} {...props} />;
}
