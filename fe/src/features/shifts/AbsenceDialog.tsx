import { useState, type FormEvent } from 'react';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { AbsenceReason, StaffUser } from '@/domain';
import { today } from '@/lib/format';
import { absenceReasonLabel } from '@/lib/status';

interface AbsenceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staff: StaffUser[];
  onSave: (body: { userId: number; startsOn: string; endsOn: string; reason: AbsenceReason; note?: string }) => Promise<unknown>;
}

/** Ghi nghỉ: người nghỉ được gỡ khỏi các ca chưa bắt đầu và không xếp lại được (DB chặn). */
export function AbsenceDialog({ open, onOpenChange, staff, onSave }: AbsenceDialogProps) {
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [reason, setReason] = useState<AbsenceReason>('LEAVE');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!userId) { setError('Chọn nhân viên.'); return; }
    if (to < from) { setError('Ngày kết thúc phải sau ngày bắt đầu.'); return; }
    setError('');
    setBusy(true);
    const ok = await onSave({ userId: Number(userId), startsOn: from, endsOn: to, reason, note: note.trim() || undefined });
    setBusy(false);
    if (ok) { setUserId(''); setNote(''); onOpenChange(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ghi nghỉ</DialogTitle>
          <DialogDescription>Người nghỉ sẽ được gỡ khỏi các ca chưa bắt đầu trong khoảng này.</DialogDescription>
        </DialogHeader>
        <form id="absence-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
          <Field label="Nhân viên" htmlFor="absence-user" className="sm:col-span-2">
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger id="absence-user" className="w-full"><SelectValue placeholder="Chọn nhân viên" /></SelectTrigger>
              <SelectContent>
                {staff.filter(u => u.isActive && (u.role === 'technician' || u.role === 'shift_lead')).map(u => (
                  <SelectItem key={u.id} value={String(u.id)}>{u.fullName} · {u.area ?? u.roleName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Từ ngày" htmlFor="absence-from">
            <Input id="absence-from" type="date" value={from} onChange={e => setFrom(e.target.value)} />
          </Field>
          <Field label="Đến ngày" htmlFor="absence-to">
            <Input id="absence-to" type="date" value={to} onChange={e => setTo(e.target.value)} />
          </Field>
          <Field label="Lý do" htmlFor="absence-reason">
            <Select value={reason} onValueChange={v => setReason(v as AbsenceReason)}>
              <SelectTrigger id="absence-reason" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(absenceReasonLabel) as AbsenceReason[]).map(r => <SelectItem key={r} value={r}>{absenceReasonLabel[r]}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Ghi chú" htmlFor="absence-note">
            <Input id="absence-note" value={note} onChange={e => setNote(e.target.value)} />
          </Field>
          {error && <p role="alert" className="text-xs text-danger sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button type="submit" form="absence-form" className="w-full" disabled={busy}>Lưu</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
