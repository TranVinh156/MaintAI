import { useState, type FormEvent } from 'react';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { AdminMachine, Criticality, MachineInput } from '@/domain';
import { AREA_OPTIONS } from '@/lib/constants';
import { DEFAULT_MACHINE_KIND, FACTORY_PLAN, machineCodePattern, machineKindOf } from '@/lib/factory-layout';
import { criticalityLabel } from '@/lib/status';

interface MachineFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: AdminMachine | null;
  onSave: (code: string | null, input: MachineInput) => Promise<unknown>;
}

const TYPE_LABEL = { L: 'L · chất lượng thấp', M: 'M · trung bình', H: 'H · cao' } as const;

const toInt = (v: string) => (v.trim() === '' ? null : Number(v));

/** Thêm / sửa hồ sơ máy (admin). L/M/H là biến thể sản phẩm AI4I — đặc trưng đầu vào của model. */
export function MachineFormDialog({ open, onOpenChange, machine, onSave }: MachineFormDialogProps) {
  const [f, setF] = useState({
    kind: DEFAULT_MACHINE_KIND, areaCode: machine?.areaCode ?? 'A', machineType: machine?.machineType ?? 'L',
    commissionedOn: machine?.commissionedOn ?? '', name: machine?.name ?? '', manufacturer: machine?.manufacturer ?? '',
    model: machine?.model ?? '', serialNo: machine?.serialNo ?? '', locationNote: machine?.locationNote ?? '',
    notes: machine?.notes ?? '', criticality: machine?.criticality ?? ('B' as Criticality),
    bay: machine?.bay?.toString() ?? '', slot: machine?.slot?.toString() ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF(prev => ({ ...prev, [k]: v }));

  const plan = FACTORY_PLAN.find(p => p.code === f.areaCode);
  const movesArea = Boolean(machine) && machine?.areaCode !== f.areaCode;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const bay = toInt(f.bay);
    const slot = toInt(f.slot);
    if (!machine && !/^[A-Z]{2,6}$/.test(f.kind)) { setError('Loại máy gồm 2–6 chữ in hoa, ví dụ CNC.'); return; }
    if ((bay === null) !== (slot === null)) { setError('Nhập đủ cả dãy và vị trí, hoặc để trống cả hai.'); return; }
    if (bay !== null && slot !== null && (!Number.isInteger(bay) || !Number.isInteger(slot) || bay < 1 || slot < 1 || bay > 20 || slot > 40)) {
      setError('Dãy từ 1–20, vị trí từ 1–40.'); return;
    }
    setError('');
    setBusy(true);
    const input: MachineInput = {
      ...(machine ? {} : { kind: f.kind }), areaCode: f.areaCode, machineType: f.machineType as MachineInput['machineType'],
      commissionedOn: f.commissionedOn || null, name: f.name, manufacturer: f.manufacturer, model: f.model, serialNo: f.serialNo,
      locationNote: f.locationNote, notes: f.notes, criticality: f.criticality,
      // Sửa máy và xoá trống vị trí: gửi 0/0 để backend bỏ vị trí.
      bay: bay ?? (machine ? 0 : null), slot: slot ?? (machine ? 0 : null),
    };
    const ok = await onSave(machine?.code ?? null, input);
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  const codeHint = machine
    ? movesArea ? `Chuyển khu sẽ cấp mã mới dạng ${machineCodePattern(machineKindOf(machine.code, machine.areaCode), f.areaCode)}xxxx.` : 'Mã máy gắn với khu, không sửa tay.'
    : `Mã sẽ cấp: ${machineCodePattern(f.kind || '…', f.areaCode)} + số thứ tự 4 chữ số tiếp theo của khu.`;
  const layoutHint = plan ? `${plan.name}: ${plan.bays} dãy × ${plan.slots} vị trí. Dãy 1 sát lối đi chính; vị trí đếm từ phía dock nhập/xuất.` : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{machine ? `Sửa ${machine.code}` : 'Thêm máy'}</DialogTitle>
          <DialogDescription>Độ quan trọng chỉ dùng để sắp thứ tự xử lý, không ảnh hưởng việc tạo cảnh báo.</DialogDescription>
        </DialogHeader>
        <form id="machine-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
          {machine ? (
            <Field label="Mã máy" htmlFor="m-code" hint={codeHint}>
              <Input id="m-code" value={machine.code} disabled />
            </Field>
          ) : (
            <Field label="Loại máy (tiền tố mã)" htmlFor="m-kind" hint={codeHint}>
              <Input id="m-kind" value={f.kind} maxLength={6} onChange={e => set('kind')(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} placeholder="CNC" />
            </Field>
          )}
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
          <Field label="Dãy trên mặt bằng" htmlFor="m-bay" hint={layoutHint}>
            <Input id="m-bay" type="number" inputMode="numeric" min={1} max={20} value={f.bay} onChange={e => set('bay')(e.target.value)} placeholder="Để trống = chưa xếp" />
          </Field>
          <Field label="Vị trí trong dãy" htmlFor="m-slot">
            <Input id="m-slot" type="number" inputMode="numeric" min={1} max={40} value={f.slot} onChange={e => set('slot')(e.target.value)} placeholder={plan ? `1–${plan.slots}` : undefined} />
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
          <Field label="Ghi chú vị trí" htmlFor="m-loc"><Input id="m-loc" value={f.locationNote} onChange={e => set('locationNote')(e.target.value)} placeholder="Ví dụ: cạnh cột C3" /></Field>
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
