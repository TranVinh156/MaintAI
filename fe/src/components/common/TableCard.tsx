import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** Card chứa bảng: bỏ padding, cắt góc bo theo card. Đặt <Table> trực tiếp bên trong. */
export function TableCard({ children, className }: { children: ReactNode; className?: string }) {
  return <Card className={cn('gap-0 overflow-hidden py-0 sm:py-0', className)}>{children}</Card>;
}
