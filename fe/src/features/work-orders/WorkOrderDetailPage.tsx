import { useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import { useWorkOrderDetail } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { BackButton } from '@/components/common/BackButton';
import { DescriptionList } from '@/components/common/DescriptionList';
import { Field } from '@/components/common/Field';
import { NoteBlock } from '@/components/common/NoteBlock';
import { PageHeader } from '@/components/common/PageHeader';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { SkillBadge } from '@/components/common/SkillBadge';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Priority, WorkOrder } from '@/domain';
import { AssigneePicker, type AssigneeChoice } from '@/features/shared/AssigneePicker';
import { LaborPanel } from '@/features/shared/LaborPanel';
import { NoSelection } from '@/features/shared/NoSelection';
import { PartsPanel } from '@/features/shared/PartsPanel';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { WorkOrderHistory } from '@/features/shared/WorkOrderHistory';
import { AREA_OPTIONS } from '@/lib/constants';
import { formatDate, formatDateTime, fromLocalInput, toLocalInput } from '@/lib/format';
import { isOverdue, OPEN_WORK_ORDER, originLabel, priorityLabel } from '@/lib/status';

type Detail = ReturnType<typeof useWorkOrderDetail>;

function ReassignDialog({ order, detail, open, onOpenChange }: { order: WorkOrder; detail: Detail; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [area, setArea] = useState(order.areaCode ?? '');
  const [assignee, setAssignee] = useState<AssigneeChoice | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const ok = await detail.reassign(area, assignee?.id ?? null, assignee?.name ?? null, note.trim() || undefined);
    setBusy(false);
    if (ok) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Giao lại {order.id}</DialogTitle>
          <DialogDescription>
            {order.status === 'Đang xử lý' ? 'Công việc đang xử lý sẽ quay về "Chờ tiếp nhận" cho người mới.' : 'Đổi khu hoặc người nhận.'}
          </DialogDescription>
        </DialogHeader>
        <Field label="Khu nhận việc" htmlFor="reassign-area">
          <Select value={area} onValueChange={v => { setArea(v); setAssignee(null); }}>
            <SelectTrigger id="reassign-area" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{AREA_OPTIONS.map(a => <SelectItem key={a.code} value={a.code}>{a.name}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <AssigneePicker source={{ kind: 'work-order', code: order.id }} area={area} value={assignee} onChange={setAssignee} />
        <Field label="Lý do" htmlFor="reassign-note">
          <Input id="reassign-note" value={note} onChange={e => setNote(e.target.value)} placeholder="Ví dụ: người cũ hết ca" />
        </Field>
        <DialogFooter>
          <Button className="w-full" disabled={busy} onClick={submit}>{assignee ? `Giao cho ${assignee.name}` : 'Giao cho cả khu'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ order, detail, open, onOpenChange }: { order: WorkOrder; detail: Detail; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [reason, setReason] = useState('');
  const submit = async () => {
    if (!reason.trim()) return;
    if (await detail.cancel(reason.trim())) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Huỷ {order.id}</DialogTitle>
          <DialogDescription>Công việc bị huỷ vẫn được lưu trong lịch sử.</DialogDescription>
        </DialogHeader>
        <Field label="Lý do huỷ" htmlFor="cancel-reason">
          <Textarea id="cancel-reason" value={reason} onChange={e => setReason(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="destructive-outline" className="w-full" disabled={!reason.trim()} onClick={submit}>Xác nhận huỷ</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManagePanel({ order, detail }: { order: WorkOrder; detail: Detail }) {
  const [dialog, setDialog] = useState<'reassign' | 'cancel' | null>(null);
  const [priority, setPriority] = useState<Priority>(order.priority ?? 2);
  const [due, setDue] = useState(toLocalInput(order.dueAtIso));
  const dirty = priority !== (order.priority ?? 2) || due !== toLocalInput(order.dueAtIso);
  const save = () => detail.update(due ? { priority, dueAt: fromLocalInput(due) } : { priority, clearDueAt: true });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Điều phối</CardTitle>
        <CardDescription>Giao lại, đổi ưu tiên, hạn hoặc huỷ.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Button onClick={() => setDialog('reassign')}>Giao lại</Button>
        <Field label="Ưu tiên" htmlFor="edit-priority">
          <ToggleGroup id="edit-priority" type="single" variant="chip" spacing={2} value={String(priority)} onValueChange={v => v && setPriority(Number(v) as Priority)}>
            {([1, 2, 3] as Priority[]).map(p => <ToggleGroupItem key={p} value={String(p)}>{priorityLabel[p]}</ToggleGroupItem>)}
          </ToggleGroup>
        </Field>
        <Field label="Hạn hoàn thành" htmlFor="edit-due" hint="Để trống = không có hạn.">
          <Input id="edit-due" type="datetime-local" value={due} onChange={e => setDue(e.target.value)} />
        </Field>
        <Button variant="outline" disabled={!dirty} onClick={() => void save()}>Lưu ưu tiên và hạn</Button>
        {order.origin !== 'ALERT' && <Button variant="destructive-outline" onClick={() => setDialog('cancel')}>Huỷ công việc</Button>}
        <ReassignDialog key={`r-${dialog}`} order={order} detail={detail} open={dialog === 'reassign'} onOpenChange={v => setDialog(v ? 'reassign' : null)} />
        <CancelDialog key={`c-${dialog}`} order={order} detail={detail} open={dialog === 'cancel'} onOpenChange={v => setDialog(v ? 'cancel' : null)} />
      </CardContent>
    </Card>
  );
}

export function WorkOrderDetailPage() {
  const { workOrderCode, go } = useWorkspace();
  const detail = useWorkOrderDetail(workOrderCode);
  if (!workOrderCode) return <NoSelection />;
  const order = detail.order;
  const open = order ? OPEN_WORK_ORDER.includes(order.status) : false;

  return (
    <RequiresApi>
      <BackButton label="Công việc" onClick={() => go('work-orders', '/truong-ca/cong-viec')} />
      {detail.error && <Alert variant="destructive" className="mb-4"><AlertDescription>{detail.error}</AlertDescription></Alert>}
      {!order ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <PageHeader
            title={order.title}
            description={`${order.machineId}${order.machineName ? ` · ${order.machineName}` : ''} · ${order.area} · ${order.id}`}
            actions={<>
              <PriorityBadge priority={order.priority} showNormal />
              {isOverdue(order) && <ToneBadge tone="danger">Quá hạn</ToneBadge>}
              <StatusBadge status={order.status} />
            </>}
          />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="grid gap-5">
              <Card>
                <CardHeader><CardTitle>Thông tin</CardTitle></CardHeader>
                <CardContent className="grid gap-4">
                  <DescriptionList columns={3} items={[
                    { label: 'Nguồn', value: order.origin ? originLabel[order.origin] : '—' },
                    { label: 'Cảnh báo', value: order.alertId ?? '—' },
                    { label: 'Kỳ PM', value: order.pmDueOn ? formatDate(order.pmDueOn) : '—' },
                    { label: 'Khu nhận việc', value: order.area },
                    { label: 'Người nhận', value: order.assignee ?? 'Cả khu' },
                    { label: 'Hạn', value: order.dueAtIso ? formatDateTime(order.dueAtIso) : '—' },
                    { label: 'Tạo bởi', value: `${order.createdBy ?? '—'} · ${formatDateTime(order.createdAtIso)}` },
                    { label: 'Tiếp nhận lúc', value: formatDateTime(order.acceptedAtIso) },
                    { label: 'Kết thúc lúc', value: formatDateTime(order.completedAtIso) },
                  ]} />
                  {order.requiredSkills && order.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      Chứng chỉ bắt buộc:{order.requiredSkills.map(s => <SkillBadge key={s.code} skill={s} />)}
                    </div>
                  )}
                  {order.additionalInstructions && <NoteBlock title="Hướng dẫn thêm">{order.additionalInstructions}</NoteBlock>}
                  {order.result && <NoteBlock title="Kết quả / lý do">{order.result}</NoteBlock>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Checklist</CardTitle>
                  <CardDescription>{order.checklist.filter(c => c.completed).length}/{order.checklist.length} mục đã xong</CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="grid gap-2 text-[13px]">
                    {order.checklist.map(c => (
                      <li key={c.id} className="flex items-center gap-2">
                        {c.completed ? <CheckCircle2 className="size-4 flex-none text-success" /> : <Circle className="size-4 flex-none text-muted-foreground" />}
                        {c.label}
                      </li>
                    ))}
                    {order.checklist.length === 0 && <li className="text-muted-foreground">Không có mục kiểm tra.</li>}
                  </ul>
                </CardContent>
              </Card>
              <WorkOrderHistory events={detail.events} />
            </div>
            <div className="grid gap-5">
              {open && detail.canManage && <ManagePanel key={`${order.id}-${order.priority}-${order.dueAtIso}`} order={order} detail={detail} />}
              <LaborPanel detail={detail} canLog={detail.canManage && Boolean(order.acceptedAtIso) && order.status !== 'Đã huỷ'} />
              <PartsPanel detail={detail} canIssue={order.status === 'Đang xử lý'} />
            </div>
          </div>
        </>
      )}
    </RequiresApi>
  );
}
