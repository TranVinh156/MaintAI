import { cva } from 'class-variance-authority';
import type { MachineStatus } from '@/domain';
import { cn } from '@/lib/utils';

const dotVariants = cva('inline-block size-2.5 flex-none rounded-full', {
  variants: {
    status: {
      active: 'bg-machine-active',
      abnormal: 'bg-machine-abnormal',
      'off-hours': 'bg-machine-off',
      degraded: 'bg-machine-degraded',
      // FR-08: mất dữ liệu trong ca không được hiển thị như "bình thường" — dùng vòng rỗng màu đỏ.
      'no-data': 'border-2 border-machine-no-data bg-transparent',
    },
  },
});

export function MachineStatusDot({ status, className }: { status: MachineStatus; className?: string }) {
  return <i aria-hidden className={cn(dotVariants({ status }), className)} />;
}
