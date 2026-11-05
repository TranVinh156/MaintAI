import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  className?: string;
}

export function EmptyState({ icon, title, description, className }: EmptyStateProps) {
  return (
    <div className={cn('px-5 py-11 text-center', className)}>
      {icon && <span className="inline-flex text-muted-foreground [&_svg]:size-5.5">{icon}</span>}
      <h3 className="mt-3 mb-1 text-base font-semibold">{title}</h3>
      {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
    </div>
  );
}
