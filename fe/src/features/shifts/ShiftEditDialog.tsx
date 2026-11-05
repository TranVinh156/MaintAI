import { useId, useState } from 'react';
import { Field } from '@/components/common/Field';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Absence, Shift, ShiftDefinition, StaffUser } from '@/domain';
import { formatDayShort } from '@/lib/format';
import { absenceReasonLabel } from '@/lib/status';

const NO_LEAD = 'none';

interface ShiftEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  areaCode: string;
  areaName: string;
  date: string;
  definition: ShiftDefinition;
  shift: Shift | undefined;
  staff: StaffUser[];
  absences: Absence[];
  onSave: (leadId: number | null, techIds: number[]) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}

function TechOption({ user, checked, onChange, absence }: { user: StaffUser; checked: boolean; onChange: (v: boolean) => void; absence?: Absence }) {
  const id = useId();
  const expired = user.skills.filter(s => s.isSafetyCert && !s.valid);
  return (
    <label htmlFor={id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md border bg-background px-3 py-2 text-[13px] has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <Checkbox id={id} checked={checked} disabled={Boolean(absence) && !checked} onCheckedChange={v => onChange(v === true)} />
      <span className="font-medium">{user.fullName}</span>
      <span className="ml-auto flex flex-wrap justify-end gap-1">
        {user.areaCode && <ToneBadge tone="neutral" size="sm">{user.area}</ToneBadge>}
        {absence && <ToneBadge tone="warning" size="sm">{absenceReasonLabel[absence.reason]}</ToneBadge>}
        {expired.length > 0 && <ToneBadge tone="danger" size="sm" title="Không nhận được việc cần chứng chỉ này">Hết hạn {expired.map(s => s.code).join(', ')}</ToneBadge>}
      </span>
    </label>
  );
}

/** Xếp người cho một ca. DB vẫn là lớp chặn cuối: trùng giờ, sai vai trò, người đang nghỉ. */
export function ShiftEditDialog({ open, onOpenChange, areaCode, areaName, date, definition, shift, staff, absences, onSave, onDelete }: ShiftEditDialogProps) {
  const [leadId, setLeadId] = useState<string>(String(shift?.members.find(m => m.role === 'LEAD')?.userId ?? NO_LEAD));
  const [techIds, setTechIds] = useState<number[]>(shift?.members.filter(m => m.role === 'TECH').map(m => m.userId) ?? []);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const showAllId = useId();

  const absentOn = (userId: number) => absences.find(a => a.userId === userId && a.startsOn <= date && date <= a.endsOn);
  const active = staff.filter(u => u.isActive);
  const leads = active.filter(u => u.role === 'shift_lead' || u.role === 'admin');
  const techs = active.filter(u => u.role === 'technician' && (showAll || u.areaCode === areaCode || techIds.includes(u.id)));
  const toggle = (id: number, on: boolean) => setTechIds(prev => (on ? [...prev, id] : prev.filter(x => x !== id)));

  const save = async () => {
    setBusy(true);
    const ok = await onSave(leadId === NO_LEAD ? null : Number(leadId), techIds);
    setBusy(false);
    if (ok) onOpenChange(false);
  };
  const remove = async () => {
    setBusy(true);
    const ok = await onDelete();
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{definition.name} · {areaName} · {formatDayShort(date)}</DialogTitle>
          <DialogDescription>{definition.startTime}–{definition.endTime}. {shift ? 'Sửa người trực.' : 'Tạo ca và xếp người trực.'}</DialogDescription>
        </DialogHeader>
        <Field label="Trưởng ca" htmlFor="shift-lead">
          <Select value={leadId} onValueChange={setLeadId}>
            <SelectTrigger id="shift-lead" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LEAD}>Không có trưởng ca</SelectItem>
              {leads.map(u => (
                <SelectItem key={u.id} value={String(u.id)} disabled={Boolean(absentOn(u.id))}>
                  {u.fullName}{u.area ? ` · ${u.area}` : ''}{absentOn(u.id) ? ' · đang nghỉ' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Kỹ thuật viên ({techIds.length})</span>
            <label htmlFor={showAllId} className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox id={showAllId} checked={showAll} onCheckedChange={v => setShowAll(v === true)} />
              Hiện cả khu khác
            </label>
          </div>
          <div className="grid max-h-80 gap-1.5 overflow-y-auto">
            {techs.map(u => <TechOption key={u.id} user={u} checked={techIds.includes(u.id)} onChange={v => toggle(u.id, v)} absence={absentOn(u.id)} />)}
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {shift?.status === 'PLANNED' ? <Button variant="destructive-outline" disabled={busy} onClick={remove}>Xoá ca</Button> : <span />}
          <Button disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu ca'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
