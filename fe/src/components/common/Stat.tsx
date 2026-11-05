import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const valueVariants = cva('text-[25px] leading-none font-semibold tracking-[-.8px]', {
  variants: {
    tone: { default: '', success: 'text-success', danger: 'text-destructive', muted: 'text-muted-foreground' },
  },
  defaultVariants: { tone: 'default' },
});

interface StatProps extends VariantProps<typeof valueVariants> {
  label: string;
  value: number | string;
  /** boxed: ô số liệu có khung (danh sách việc). plain: chỉ số nằm trong panel (sơ đồ). */
  layout?: 'plain' | 'boxed';
  className?: string;
}

export function Stat({ label, value, tone, layout = 'plain', className }: StatProps) {
  return (
    <div className={cn('grid gap-2', layout === 'boxed' && 'rounded-xl border bg-card p-3.5 sm:px-4.5 sm:py-4', className)}>
      <span className="text-xs text-muted-foreground sm:text-[13px]">{label}</span>
      <b className={valueVariants({ tone })}>{value}</b>
    </div>
  );
}
