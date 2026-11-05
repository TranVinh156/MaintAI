import { useState } from 'react';
import { Users } from 'lucide-react';
import { apiConfigured } from '@/api';
import { useCurrentShifts } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { Field } from '@/components/common/Field';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { CurrentShift } from '@/domain';
import { ALL_AREAS } from '@/lib/constants';
import { formatDateTime } from '@/lib/format';

function HandoverDialog({ item, onClose, onSubmit }: { item: CurrentShift; onClose: () => void; onSubmit: (note: string) => Promise<unknown> }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const ok = await onSubmit(note.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bàn giao {item.shift?.shiftName} · {item.area}</DialogTitle>
          <DialogDescription>
            Hệ thống tự đính kèm {item.openAlerts} cảnh báo và {item.openWorkOrders} công việc còn mở tại thời điểm bàn giao.
          </DialogDescription>
        </DialogHeader>
        <Field label="Nội dung bàn giao" htmlFor="handover-note">
          <Textarea id="handover-note" value={note} onChange={e => setNote(e.target.value)} placeholder="Máy cần theo dõi, việc dở dang, phụ tùng đang chờ…" />
        </Field>
        <DialogFooter>
          <Button className="w-full" disabled={busy || !note.trim()} onClick={submit}>Xác nhận bàn giao</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Ai đang trực mỗi khu (fn_on_duty: đã bỏ người nghỉ / bị khoá), việc còn mở, bàn giao ca. */
export function CurrentShiftPanel() {
  const { filterArea, isLead, isAdmin, userArea, go } = useWorkspace();
  const { current, handover } = useCurrentShifts();
  const [handing, setHanding] = useState<CurrentShift | null>(null);
  if (!apiConfigured) return null;
  const visible = current.filter(c => filterArea === ALL_AREAS || c.area === filterArea);

  return (
    <Card className="mb-3.5 xl:mb-5">
      <CardHeader>
        <CardTitle>Ca hiện tại</CardTitle>
        <CardDescription>Người đang trực và việc còn mở theo khu</CardDescription>
        <CardAction><Button variant="link" onClick={() => go('shifts', '/truong-ca/phan-ca')}>Xem lịch ca</Button></CardAction>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {visible.map(c => {
          const lead = c.onDuty.find(p => p.role === 'LEAD');
          const techs = c.onDuty.filter(p => p.role === 'TECH');
          const canHandover = isLead && c.shift && !c.shift.handedOver && (isAdmin || c.area === userArea);
          return (
            <Card key={c.areaCode} variant="inset" className="gap-2.5 px-3.75 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{c.area}</h3>
                {c.shift
                  ? <ToneBadge tone="success" size="sm">{c.shift.shiftName} · {c.shift.startTime}–{c.shift.endTime}</ToneBadge>
                  : <ToneBadge tone="neutral" size="sm">Ngoài ca</ToneBadge>}
              </div>
              {c.shift ? (
                <div className="grid gap-1 text-[13px]">
                  <span className={lead ? undefined : 'text-warning'}><Users className="mr-1 inline size-3.5" aria-hidden />{lead ? lead.name : 'Không có trưởng ca trực'}</span>
                  <span className={techs.length ? 'text-foreground/80' : 'text-danger'}>
                    {techs.length ? techs.map(t => t.name).join(', ') : 'Không có kỹ thuật viên trực'}
                  </span>
                </div>
              ) : (
                <p className="text-[13px] text-muted-foreground">
                  {c.nextShift ? `Ca kế tiếp: ${c.nextShift.shiftName} lúc ${formatDateTime(c.nextShift.startsAt)}` : 'Chưa có ca kế tiếp.'}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <ToneBadge tone={c.openAlerts ? 'danger' : 'neutral'} size="sm">{c.openAlerts} cảnh báo mở</ToneBadge>
                <ToneBadge tone={c.openWorkOrders ? 'warning' : 'neutral'} size="sm">{c.openWorkOrders} việc mở</ToneBadge>
                {c.shift?.handedOver && <ToneBadge tone="info" size="sm">Đã bàn giao</ToneBadge>}
              </div>
              {canHandover && <Button variant="outline" size="sm" onClick={() => setHanding(c)}>Bàn giao ca</Button>}
            </Card>
          );
        })}
      </CardContent>
      {handing?.shift && (
        <HandoverDialog item={handing} onClose={() => setHanding(null)} onSubmit={note => handover(handing.shift!.id, note, null)} />
      )}
    </Card>
  );
}
