import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { Skill, SkillGrant, StaffUser } from '@/domain';
import { today } from '@/lib/format';

interface SkillsDialogProps {
  user: StaffUser;
  skills: Skill[];
  onClose: () => void;
  onSave: (grants: SkillGrant[]) => Promise<unknown>;
}

/** Hạn gợi ý = ngày cấp + validity_months của kỹ năng. */
const suggestExpiry = (certifiedOn: string, months: number | null) => {
  if (!months) return null;
  const d = new Date(certifiedOn);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
};

/**
 * Cấp / gia hạn / thu hồi kỹ năng của một người (admin). Chứng chỉ an toàn hết hạn => người đó KHÔNG được giao
 * và KHÔNG tiếp nhận được công việc cần chứng chỉ (D2).
 */
export function SkillsDialog({ user, skills, onClose, onSave }: SkillsDialogProps) {
  const [grants, setGrants] = useState<Record<string, SkillGrant>>(
    Object.fromEntries(user.skills.map(s => [s.code, { code: s.code, certifiedOn: s.certifiedOn, expiresOn: s.expiresOn }])),
  );
  const [busy, setBusy] = useState(false);
  const toggle = (s: Skill, on: boolean) => setGrants(prev => {
    const next = { ...prev };
    if (on) next[s.code] = { code: s.code, certifiedOn: today(), expiresOn: suggestExpiry(today(), s.validityMonths) };
    else delete next[s.code];
    return next;
  });
  const patch = (code: string, field: 'certifiedOn' | 'expiresOn', value: string) =>
    setGrants(prev => ({ ...prev, [code]: { ...prev[code], [field]: value || null } as SkillGrant }));
  const save = async () => {
    setBusy(true);
    const ok = await onSave(Object.values(grants));
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Kỹ năng & chứng chỉ · {user.fullName}</DialogTitle>
          <DialogDescription>Chứng chỉ an toàn hết hạn sẽ chặn giao và tiếp nhận công việc cần chứng chỉ đó.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2">
          {skills.filter(s => !s.retired || grants[s.code]).map(s => {
            const g = grants[s.code];
            const id = `skill-${s.code}`;
            return (
              <li key={s.code} className="grid gap-2 rounded-md border bg-background px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_150px_150px] sm:items-center">
                <label htmlFor={id} className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium">
                  <Checkbox id={id} checked={Boolean(g)} onCheckedChange={v => toggle(s, v === true)} />
                  {s.isSafetyCert && <ShieldCheck className="size-4 text-warning" aria-label="Chứng chỉ an toàn" />}
                  {s.name}
                </label>
                {g && <>
                  <Input type="date" aria-label={`Ngày cấp ${s.name}`} value={g.certifiedOn} onChange={e => patch(s.code, 'certifiedOn', e.target.value)} />
                  <Input type="date" aria-label={`Hết hạn ${s.name}`} value={g.expiresOn ?? ''} onChange={e => patch(s.code, 'expiresOn', e.target.value)} />
                </>}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">Cột thứ hai là ngày cấp, cột thứ ba là ngày hết hạn (để trống = không hết hạn).</p>
        <DialogFooter>
          <Button className="w-full sm:w-auto" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu chứng chỉ'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
