import { cn } from '@/lib/utils';

export function Brand({ className }: { className?: string }) {
  return (
    <div aria-label="MaintAI" className={cn('inline-flex w-max items-center text-[26px] leading-none font-semibold tracking-[-1.3px] text-foreground', className)}>
      <span className="-mr-px text-[31px] leading-[.9] font-extrabold tracking-[-2px] text-primary">M</span>
      <span>aintAI</span>
    </div>
  );
}
