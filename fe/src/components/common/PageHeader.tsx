import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Eyebrow } from './Eyebrow';

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  eyebrow?: string;
  /** Bộ lọc / tìm kiếm / nút hành động bên phải tiêu đề. */
  actions?: ReactNode;
  /** Một dòng, ít khoảng trống — cho trang cần dồn chiều cao cho nội dung chính (Tổng quan). */
  compact?: boolean;
}

/** Tiêu đề trang. Mỗi trang có đúng một PageHeader (một thẻ h1). */
export function PageHeader({ title, description, eyebrow, actions, compact }: PageHeaderProps) {
  return (
    <div className={cn('flex flex-col items-start justify-between gap-4 md:flex-row md:gap-6', compact ? 'mb-3 md:items-center' : 'mt-2 mb-5 sm:mb-6')}>
      <div>
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className={cn('text-[25px] leading-tight font-semibold tracking-[-1px]', compact ? 'sm:text-[26px]' : 'mb-1.5 sm:text-[30px]')}>{title}</h1>
        {description && <div className="text-sm leading-normal text-muted-foreground sm:text-[15px]">{description}</div>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-stretch gap-2.5 sm:items-center md:w-auto md:justify-end">{actions}</div>}
    </div>
  );
}
