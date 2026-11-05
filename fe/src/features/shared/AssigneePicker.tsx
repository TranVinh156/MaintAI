import { useId, useState } from 'react';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { useCandidates, type CandidateSource } from '@/app/management';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

export interface AssigneeChoice { id: number; name: string }

interface AssigneePickerProps {
  source: CandidateSource | null;
  /** Mã hoặc tên khu nhận việc. */
  area: string;
  value: AssigneeChoice | null;
  onChange: (value: AssigneeChoice | null) => void;
  disabled?: boolean;
}

/**
 * D1: giao theo khu (mọi KTV của khu thấy và tiếp nhận) hoặc đích danh (chỉ người được chọn).
 * D2: người thiếu / hết hạn chứng chỉ bắt buộc không chọn được (DB cũng chặn).
 */
export function AssigneePicker({ source, area, value, onChange, disabled }: AssigneePickerProps) {
  const [mode, setMode] = useState<'area' | 'person'>(value ? 'person' : 'area');
  const [allAreas, setAllAreas] = useState(false);
  const allAreasId = useId();
  const { data, loading, error } = useCandidates(mode === 'person' ? source : null, area);
  const list = (data?.candidates ?? []).filter(c => allAreas || c.sameArea);

  const switchMode = (next: string) => {
    if (!next) return;
    setMode(next as 'area' | 'person');
    if (next === 'area') onChange(null);
  };

  return (
    <div className="grid gap-3">
      <ToggleGroup type="single" variant="chip" spacing={2} value={mode} onValueChange={switchMode} disabled={disabled} aria-label="Cách giao việc">
        <ToggleGroupItem value="area">Giao theo khu</ToggleGroupItem>
        <ToggleGroupItem value="person">Giao đích danh</ToggleGroupItem>
      </ToggleGroup>

      {mode === 'area' ? (
        <p className="text-xs text-muted-foreground">Mọi kỹ thuật viên đủ chứng chỉ của khu đều thấy và tiếp nhận được.</p>
      ) : (
        <div className="grid gap-2">
          {data && data.requiredSkills.length > 0 && (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Chứng chỉ bắt buộc:
              {data.requiredSkills.map(s => <ToneBadge key={s.code} tone="warning" size="sm">{s.name}</ToneBadge>)}
            </p>
          )}
          <label htmlFor={allAreasId} className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox id={allAreasId} checked={allAreas} onCheckedChange={v => setAllAreas(v === true)} />
            Hiện cả kỹ thuật viên khu khác
          </label>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          {loading && !data && <Skeleton className="h-24 w-full" />}
          <ul className="grid max-h-72 gap-1.5 overflow-y-auto" aria-label="Kỹ thuật viên">
            {list.map(c => {
              const selected = value?.id === c.userId;
              return (
                <li key={c.userId}>
                  <button
                    type="button"
                    disabled={disabled || !c.qualified}
                    aria-pressed={selected}
                    onClick={() => onChange(selected ? null : { id: c.userId, name: c.name })}
                    className={cn(
                      'grid w-full gap-1.5 rounded-md border bg-background px-3 py-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
                      c.qualified && 'hover:border-foreground/30',
                      selected && 'border-success-border bg-success-soft',
                      !c.qualified && 'cursor-not-allowed opacity-70',
                    )}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      {selected ? <CheckCircle2 className="size-4 text-success" /> : !c.qualified && <ShieldAlert className="size-4 text-danger" />}
                      {c.name}
                      <span className="ml-auto text-xs font-normal text-muted-foreground">{c.area} · {c.openWorkOrders} việc đang giữ</span>
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {c.onDuty && <ToneBadge tone="success" size="sm">Đang trực</ToneBadge>}
                      {c.absentToday && <ToneBadge tone="warning" size="sm">Nghỉ hôm nay</ToneBadge>}
                      {c.matchesFailureType && <ToneBadge tone="info" size="sm">Hợp loại hỏng</ToneBadge>}
                      {!c.qualified && <ToneBadge tone="danger" size="sm">Thiếu: {c.missing.join(', ')}</ToneBadge>}
                    </span>
                  </button>
                </li>
              );
            })}
            {data && list.length === 0 && <li className="text-xs text-muted-foreground">Không có kỹ thuật viên phù hợp.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
