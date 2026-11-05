import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface DescriptionListProps {
  items: { label: string; value: ReactNode }[];
  /** Số cột từ breakpoint sm. */
  columns?: 1 | 2 | 3;
  className?: string;
}

/** Cặp nhãn – giá trị dạng ô (hồ sơ máy, nhân viên, công việc). */
export function DescriptionList({ items, columns = 2, className }: DescriptionListProps) {
  return (
    <dl className={cn('grid gap-2', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-3', className)}>
      {items.map(({ label, value }) => (
        <div key={label} className="grid min-h-15 content-start gap-1 rounded-md border bg-background p-3">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-[13px] font-medium break-words">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
