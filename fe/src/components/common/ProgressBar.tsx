import { cn } from '@/lib/utils';

interface ProgressBarProps {
  value: number;
  max: number;
  /** Nhãn đọc màn hình, ví dụ "Tiến độ CV-0021". */
  label: string;
  tone?: 'default' | 'success' | 'muted';
  className?: string;
}

/** Thanh tiến độ mảnh dựng trên <progress> gốc (đọc màn hình hiểu sẵn), màu lấy từ token. */
export function ProgressBar({ value, max, label, tone = 'default', className }: ProgressBarProps) {
  return (
    <progress
      value={value}
      max={Math.max(max, 1)}
      aria-label={label}
      className={cn(
        'h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted',
        tone === 'default' && '[&::-moz-progress-bar]:bg-info [&::-webkit-progress-value]:bg-info',
        tone === 'success' && '[&::-moz-progress-bar]:bg-success [&::-webkit-progress-value]:bg-success',
        tone === 'muted' && '[&::-moz-progress-bar]:bg-muted-foreground/40 [&::-webkit-progress-value]:bg-muted-foreground/40',
        className,
      )}
    />
  );
}
