import { useMemo, useState, type FormEvent } from 'react';
import { useWorkOrderForm } from '@/app/management';
import { Field } from '@/components/common/Field';
import { SkillBadge } from '@/components/common/SkillBadge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Priority } from '@/domain';
import { AssigneePicker, type AssigneeChoice } from '@/features/shared/AssigneePicker';
import { AREA_OPTIONS } from '@/lib/constants';
import { fromLocalInput } from '@/lib/format';
import { priorityLabel } from '@/lib/status';

const NO_TEMPLATE = 'none';

/** Trưởng ca tạo công việc thủ công (D1: giao theo khu hoặc đích danh). */
export function CreateWorkOrderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { templates, machines, create } = useWorkOrderForm(open);
  const [machineId, setMachineId] = useState('');
  const [title, setTitle] = useState('');
  const [templateCode, setTemplateCode] = useState(NO_TEMPLATE);
  const [extraItems, setExtraItems] = useState('');
  const [instructions, setInstructions] = useState('');
  const [priority, setPriority] = useState<Priority>(2);
  const [due, setDue] = useState('');
  const [areaCode, setAreaCode] = useState('');
  const [assignee, setAssignee] = useState<AssigneeChoice | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const machine = machines.find(m => m.code === machineId);
  const area = areaCode || machine?.areaCode || '';
  const template = templates.find(t => t.code === templateCode);
  const requiredSkills = useMemo(() => template?.requiredSkills.map(s => s.code) ?? [], [template]);

  const reset = () => {
    setMachineId(''); setTitle(''); setTemplateCode(NO_TEMPLATE); setExtraItems(''); setInstructions('');
    setPriority(2); setDue(''); setAreaCode(''); setAssignee(null); setError('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!machine) { setError('Chọn máy cần làm việc.'); return; }
    if (!title.trim()) { setError('Nhập tiêu đề công việc.'); return; }
    const dueAt = fromLocalInput(due);
    if (dueAt && new Date(dueAt).getTime() < Date.now()) { setError('Hạn hoàn thành phải ở tương lai.'); return; }
    setError('');
    setBusy(true);
    const created = await create({
      machineId: machine.code, title: title.trim(), instructions: instructions.trim() || undefined, priority, dueAt,
      areaCode: area, assigneeId: assignee?.id ?? null, templateCode: template?.code ?? null,
      items: extraItems.split('\n').map(s => s.trim()).filter(Boolean),
    });
    setBusy(false);
    if (created) { reset(); onOpenChange(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tạo công việc</DialogTitle>
          <DialogDescription>Công việc không xuất phát từ cảnh báo: kiểm tra định kỳ, vệ sinh, hỗ trợ sản xuất…</DialogDescription>
        </DialogHeader>
        <form id="create-work-order" className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
          <Field label="Máy" htmlFor="wo-machine">
            <Select value={machineId} onValueChange={v => { setMachineId(v); setAssignee(null); }}>
              <SelectTrigger id="wo-machine" className="w-full"><SelectValue placeholder="Chọn máy" /></SelectTrigger>
              <SelectContent>
                {machines.map(m => <SelectItem key={m.code} value={m.code}>{m.code} · {m.area}{m.name ? ` · ${m.name}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Khu nhận việc" htmlFor="wo-area" hint="Mặc định là khu của máy.">
            <Select value={area} onValueChange={v => { setAreaCode(v); setAssignee(null); }} disabled={!machine}>
              <SelectTrigger id="wo-area" className="w-full"><SelectValue placeholder="Chọn máy trước" /></SelectTrigger>
              <SelectContent>{AREA_OPTIONS.map(a => <SelectItem key={a.code} value={a.code}>{a.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Tiêu đề" htmlFor="wo-title" className="sm:col-span-2">
            <Input id="wo-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Ví dụ: Vệ sinh bể dung dịch làm mát" />
          </Field>
          <Field label="Mẫu checklist" htmlFor="wo-template" className="sm:col-span-2"
            hint={template?.requiredSkills.length
              ? <span className="flex flex-wrap items-center gap-1.5">Cần chứng chỉ: {template.requiredSkills.map(s => <SkillBadge key={s.code} skill={s} />)}</span>
              : 'Mẫu có thể kèm chứng chỉ an toàn bắt buộc (vd. LOTO).'}>
            <Select value={templateCode} onValueChange={v => { setTemplateCode(v); setAssignee(null); }}>
              <SelectTrigger id="wo-template" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_TEMPLATE}>Không dùng mẫu</SelectItem>
                {templates.map(t => <SelectItem key={t.code} value={t.code}>{t.title} ({t.items.length} mục)</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Mục kiểm tra thêm" htmlFor="wo-items" hint="Mỗi dòng một mục." className="sm:col-span-2">
            <Textarea id="wo-items" value={extraItems} onChange={e => setExtraItems(e.target.value)} placeholder={'Chụp ảnh trước và sau khi làm\nGhi số giờ chạy máy'} />
          </Field>
          <Field label="Hướng dẫn thêm" htmlFor="wo-instructions" className="sm:col-span-2">
            <Textarea id="wo-instructions" value={instructions} onChange={e => setInstructions(e.target.value)} />
          </Field>
          <Field label="Ưu tiên" htmlFor="wo-priority">
            <ToggleGroup id="wo-priority" type="single" variant="chip" spacing={2} value={String(priority)} onValueChange={v => v && setPriority(Number(v) as Priority)}>
              {([1, 2, 3] as Priority[]).map(p => <ToggleGroupItem key={p} value={String(p)}>{priorityLabel[p]}</ToggleGroupItem>)}
            </ToggleGroup>
          </Field>
          <Field label="Hạn hoàn thành" htmlFor="wo-due">
            <Input id="wo-due" type="datetime-local" value={due} onChange={e => setDue(e.target.value)} />
          </Field>
          <Field label="Giao cho" htmlFor="wo-assignee" className="sm:col-span-2">
            <div id="wo-assignee">
              {area
                ? <AssigneePicker source={{ kind: 'skills', skills: requiredSkills }} area={area} value={assignee} onChange={setAssignee} />
                : <p className="text-xs text-muted-foreground">Chọn máy để xem người nhận phù hợp.</p>}
            </div>
          </Field>
          {error && <p role="alert" className="text-xs text-danger sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button type="submit" form="create-work-order" className="w-full sm:w-auto" disabled={busy}>
            {busy ? 'Đang tạo…' : assignee ? `Tạo và giao cho ${assignee.name}` : 'Tạo và giao cho cả khu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
