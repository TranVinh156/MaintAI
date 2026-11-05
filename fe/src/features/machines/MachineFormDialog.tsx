import { useState, type FormEvent } from 'react';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { AdminMachine, Criticality, MachineInput } from '@/domain';
import { AREA_OPTIONS } from '@/lib/constants';
import { criticalityLabel } from '@/lib/status';

interface MachineFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: AdminMachine | null;
  onSave: (code: string | null, input: MachineInput) => Promise<unknown>;
}

const TYPE_LABEL = { L: 'L · chất lượng thấp', M: 'M · trung bình', H: 'H · cao' } as const;

/** Thêm / sửa hồ sơ máy (admin). L/M/H là biến thể sản phẩm AI4I — đặc trưng đầu vào của model. */
export function MachineFormDialog({ open, onOpenChange, machine, onSave }: MachineFormDialogProps) {
  const [f, setF] = useState({
    code: machine?.code ?? '', areaCode: machine?.areaCode ?? 'A', machineType: machine?.machineType ?? 'L',
    commissionedOn: machine?.commissionedOn ?? '', name: machine?.name ?? '', manufacturer: machine?.manufacturer ?? '',
    model: machine?.model ?? '', serialNo: machine?.serialNo ?? '', locationNote: machine?.locationNote ?? '',
    notes: machine?.notes ?? '', criticality: machine?.criticality ?? ('B' as Criticality),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF(prev => ({ ...prev, [k]: v }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!machine && !/^[A-Z]+-[0-9]{2,}$/.test(f.code)) { setError('Mã máy dạng CNC-48 (chữ in hoa, gạch ngang, ít nhất 2 chữ số).'); return; }
    setError('');
    setBusy(true);
    const input: MachineInput = {
      ...(machine ? {} : { code: f.code }), areaCode: f.areaCode, machineType: f.machineType as MachineInput['machineType'],
      commissionedOn: f.commissionedOn || null, name: f.name, manufacturer: f.manufacturer, model: f.model, serialNo: f.serialNo,
      locationNote: f.locationNote, notes: f.notes, criticality: f.criticality,
    };
    const ok = await onSave(machine?.code ?? null, input);
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{machine ? `Sửa ${machine.code}` : 'Thêm máy'}</DialogTitle>
          <DialogDescription>Độ quan trọng chỉ dùng để sắp thứ tự xử lý, không ảnh hưởng việc tạo cảnh báo.</DialogDescription>
        </DialogHeader>
        <form id="machine-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
          <Field label="Mã máy" htmlFor="m-code">
            <Input id="m-code" value={f.code} disabled={Boolean(machine)} onChange={e => set('code')(e.target.value.toUpperCase())} placeholder="CNC-48" />
          </Field>
          <Field label="Tên" htmlFor="m-name">
            <Input id="m-name" value={f.name} onChange={e => set('name')(e.target.value)} />
          </Field>
          <Field label="Khu" htmlFor="m-area">
            <Select value={f.areaCode} onValueChange={set('areaCode')}>
              <SelectTrigger id="m-area" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{AREA_OPTIONS.map(a => <SelectItem key={a.code} value={a.code}>{a.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Độ quan trọng" htmlFor="m-crit">
            <Select value={f.criticality} onValueChange={set('criticality')}>
              <SelectTrigger id="m-crit" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{(['A', 'B', 'C'] as Criticality[]).map(c => <SelectItem key={c} value={c}>{criticalityLabel[c]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Biến thể sản phẩm (AI4I)" htmlFor="m-type">
            <Select value={f.machineType} onValueChange={set('machineType')}>
              <SelectTrigger id="m-type" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{(['L', 'M', 'H'] as const).map(t => <SelectItem key={t} value={t}>{TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Ngày đưa vào sử dụng" htmlFor="m-comm">
            <Input id="m-comm" type="date" value={f.commissionedOn} onChange={e => set('commissionedOn')(e.target.value)} />
          </Field>
          <Field label="Hãng" htmlFor="m-man"><Input id="m-man" value={f.manufacturer} onChange={e => set('manufacturer')(e.target.value)} /></Field>
          <Field label="Model" htmlFor="m-model"><Input id="m-model" value={f.model} onChange={e => set('model')(e.target.value)} /></Field>
          <Field label="Số serial" htmlFor="m-serial"><Input id="m-serial" value={f.serialNo} onChange={e => set('serialNo')(e.target.value)} /></Field>
          <Field label="Vị trí" htmlFor="m-loc"><Input id="m-loc" value={f.locationNote} onChange={e => set('locationNote')(e.target.value)} /></Field>
          <Field label="Ghi chú" htmlFor="m-notes" className="sm:col-span-2">
            <Textarea id="m-notes" value={f.notes} onChange={e => set('notes')(e.target.value)} />
          </Field>
          {error && <p role="alert" className="text-xs text-danger sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button type="submit" form="machine-form" className="w-full sm:w-auto" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
