import { useState } from 'react';
import { Users } from 'lucide-react';
import { apiConfigured } from '@/api';
import { useCurrentShifts } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { Field } from '@/components/common/Field';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { CurrentShift } from '@/domain';
import { ALL_AREAS } from '@/lib/constants';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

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

/** Ai đang trực mỗi khu (fn_on_duty: đã bỏ người nghỉ / bị khoá), việc còn mở, bàn giao ca. Bản gọn cho dải dưới sơ đồ. */
export function CurrentShiftPanel({ className }: { className?: string }) {
  const { filterArea, isLead, isAdmin, userArea, go } = useWorkspace();
  const { current, handover } = useCurrentShifts();
  const [handing, setHanding] = useState<CurrentShift | null>(null);
  if (!apiConfigured) return null;
  const visible = current.filter(c => filterArea === ALL_AREAS || c.area === filterArea);

  return (
    <Card className={cn('min-h-0 gap-2.5 py-3.5 sm:gap-2.5 sm:py-3.5', className)}>
      <CardHeader className="flex-none">
        <CardTitle>Ca hiện tại <span className="text-xs font-normal text-muted-foreground">· người trực, cảnh báo (CB) và việc còn mở</span></CardTitle>
        <CardAction><Button variant="link" size="xs" onClick={() => go('shifts', '/truong-ca/phan-ca')}>Xem lịch ca</Button></CardAction>
      </CardHeader>
      <CardContent className="min-h-0 flex-1 overflow-y-auto">
        <ul className="grid gap-1.5">
          {visible.map(c => {
            const lead = c.onDuty.find(p => p.role === 'LEAD');
            const techs = c.onDuty.filter(p => p.role === 'TECH');
            const canHandover = isLead && c.shift && !c.shift.handedOver && (isAdmin || c.area === userArea);
            const who = c.shift
              ? `${c.shift.shiftName} ${c.shift.startTime}–${c.shift.endTime} · ${lead ? lead.name : 'không có trưởng ca'} · ${techs.length ? techs.map(t => t.name).join(', ') : 'không có KTV'}`
              : c.nextShift ? `Ngoài ca · ca kế: ${c.nextShift.shiftName} lúc ${formatDateTime(c.nextShift.startsAt)}` : 'Ngoài ca · chưa có ca kế tiếp';
            return (
              <li key={c.areaCode} title={who} className="flex min-w-0 items-center gap-2 rounded-md border bg-background px-2.5 py-1 text-xs">
                <b className="w-11 flex-none text-[13px]">{c.area}</b>
                {c.shift ? (
                  <span className="min-w-0 flex-1 truncate">
                    <span className="text-muted-foreground">{c.shift.shiftName} · </span>
                    <span className={lead ? undefined : 'text-warning'}>{lead ? lead.name : 'Không có trưởng ca'}</span>
                    <span className={techs.length ? 'text-muted-foreground' : 'text-danger'}> · <Users className="inline size-3" aria-hidden /> {techs.length ? `${techs.length} KTV` : 'không có KTV'}</span>
                  </span>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">Ngoài ca</span>
                )}
                <ToneBadge tone={c.openAlerts ? 'danger' : 'neutral'} size="sm">{c.openAlerts} CB</ToneBadge>
                <ToneBadge tone={c.openWorkOrders ? 'warning' : 'neutral'} size="sm">{c.openWorkOrders} việc</ToneBadge>
                {c.shift?.handedOver && <ToneBadge tone="info" size="sm">Đã giao ca</ToneBadge>}
                {canHandover && <Button variant="outline" size="xs" onClick={() => setHanding(c)}>Bàn giao</Button>}
              </li>
            );
          })}
        </ul>
      </CardContent>
      {handing?.shift && (
        <HandoverDialog item={handing} onClose={() => setHanding(null)} onSubmit={note => handover(handing.shift!.id, note, null)} />
      )}
    </Card>
  );
}
