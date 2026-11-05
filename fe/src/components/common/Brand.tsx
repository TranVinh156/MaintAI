import { cn } from '@/lib/utils';

export function Brand({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  const logoColor = inverse ? 'text-white' : 'text-primary';

  return (
    <div role="img" aria-label="MaintAI" className={cn('inline-flex w-max items-center gap-[.08em] font-brand text-[26px] leading-none tracking-[-.01em]', logoColor, className)}>
      <svg aria-hidden="true" viewBox="0 0 48 48" className="size-[1.05em] shrink-0" fill="none">
        <circle cx="24" cy="24" r="17" stroke="currentColor" strokeWidth="5" strokeDasharray="5.5 7.85" />
        <circle cx="24" cy="24" r="12.5" stroke="currentColor" strokeWidth="2" />
        <path d="M24 16 Q24 24 32 24 Q24 24 24 32 Q24 24 16 24 Q24 24 24 16Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
      </svg>
      <span className="inline-flex items-center">
        <span className="font-medium">Maint</span><span className="font-light">AI</span>
      </span>
    </div>
  );
}
