import type { ComponentProps } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type SearchInputProps = Omit<ComponentProps<'input'>, 'onChange' | 'type' | 'value'> & {
  value: string;
  onValueChange: (value: string) => void;
};

/** Ô tìm kiếm dạng pill trên toolbar trang. */
export function SearchInput({ value, onValueChange, className, placeholder = 'Tìm kiếm', ...props }: SearchInputProps) {
  return (
    <div className={cn('relative min-w-full flex-1 sm:min-w-64 sm:flex-none', className)}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={e => onValueChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10.5 rounded-full pl-10 text-[13px]"
        {...props}
      />
    </div>
  );
}
