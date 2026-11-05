import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

interface ChecklistItemProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Mục do trưởng ca bổ sung — nhấn mạnh nhẹ. */
  highlighted?: boolean;
}

export function ChecklistItem({ label, checked, onCheckedChange, disabled, highlighted }: ChecklistItemProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex min-h-10.5 cursor-pointer items-center gap-3 text-sm',
        highlighted && 'rounded-md border border-success-border bg-success-soft px-3 py-2',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={v => onCheckedChange(v === true)} />
      <span>{label}</span>
    </label>
  );
}
