import type { ComponentType } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useWorkspace, type WorkflowDialog as DialogKind } from '@/app/workspace';
import { Field } from '@/components/common/Field';
import { NoteBlock } from '@/components/common/NoteBlock';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

function AssignBody() {
  const { currentAlert, areaToAssign, assigneeToAssign, checklistOptions, checked, additionalInstructions, assigning, assignWork } = useWorkspace();
  const target = assigneeToAssign ? `${assigneeToAssign.name} (${areaToAssign})` : areaToAssign;
  return (
    <>
      <DialogDescription>
        Giao checklist đã xác nhận của <b className="text-foreground">{currentAlert?.machineId}</b> đến <b className="text-foreground">{target}</b>.
        {assigneeToAssign ? ' Chỉ người này tiếp nhận được.' : ' Mọi kỹ thuật viên đủ chứng chỉ của khu tiếp nhận được.'}
      </DialogDescription>
      <ul className="grid gap-2 text-[13px]">
        {checklistOptions.map(({ id, label }) => (
          <li key={id} className="flex items-center gap-2">
            {checked.includes(id)
              ? <CheckCircle2 className="size-4 flex-none text-success" />
              : <span aria-hidden className="size-4 flex-none rounded-full border" />}
            <span className={checked.includes(id) ? undefined : 'text-muted-foreground'}>{label}</span>
          </li>
        ))}
      </ul>
      <NoteBlock title="Yêu cầu bổ sung">{additionalInstructions.trim() || 'Không có yêu cầu bổ sung.'}</NoteBlock>
      <DialogFooter>
        <Button className="w-full" disabled={assigning} onClick={assignWork}>{assigning ? 'Đang giao việc…' : `Giao việc cho ${assigneeToAssign?.name ?? areaToAssign}`}</Button>
      </DialogFooter>
    </>
  );
}

function EscalateBody() {
  const { currentAlert, escalateNote, setEscalateNote, escalate } = useWorkspace();
  return (
    <>
      <DialogDescription>Chuyển cảnh báo <b className="text-foreground">{currentAlert?.id}</b> cho cấp quản lý tiếp theo.</DialogDescription>
      <Field label="Ghi chú bàn giao" htmlFor="escalate-note">
        <Textarea id="escalate-note" value={escalateNote} onChange={e => setEscalateNote(e.target.value)} placeholder="Mô tả ngắn lý do chuyển cấp" />
      </Field>
      <DialogFooter>
        <Button className="w-full" onClick={escalate}>Xác nhận chuyển cấp</Button>
      </DialogFooter>
    </>
  );
}

function FalseAlarmBody() {
  const { falseReason, setFalseReason, markFalse } = useWorkspace();
  return (
    <>
      <DialogDescription>Ghi rõ dấu hiệu thực tế để lưu lại kết quả đánh giá.</DialogDescription>
      <Field label="Lý do cảnh báo sai" htmlFor="false-reason">
        <Textarea id="false-reason" value={falseReason} onChange={e => setFalseReason(e.target.value)} placeholder="Nhập lý do và bằng chứng kiểm tra" />
      </Field>
      <DialogFooter>
        <Button className="w-full" onClick={markFalse}>Xác nhận cảnh báo sai</Button>
      </DialogFooter>
    </>
  );
}

function FinishBody() {
  const { complete } = useWorkspace();
  return (
    <>
      <DialogDescription>Kết quả và các mục checklist đã hoàn tất sẽ được ghi vào lịch sử xử lý.</DialogDescription>
      <DialogFooter>
        <Button className="w-full" onClick={complete}>Lưu kết quả và đóng cảnh báo</Button>
      </DialogFooter>
    </>
  );
}

const BODIES: Record<DialogKind, ComponentType> = { assign: AssignBody, escalate: EscalateBody, false: FalseAlarmBody, finish: FinishBody };

/** Hộp thoại xác nhận cho các bước nghiệp vụ: giao việc, chuyển cấp, cảnh báo sai, hoàn tất. */
export function WorkflowDialog() {
  const { dialog, setDialog, areaToAssign } = useWorkspace();
  const titles: Record<DialogKind, string> = {
    assign: `Xác nhận giao việc · ${areaToAssign}`,
    escalate: 'Chuyển cấp cảnh báo',
    false: 'Đánh dấu cảnh báo sai',
    finish: 'Hoàn tất kiểm tra',
  };
  const Body = dialog ? BODIES[dialog] : null;
  return (
    <Dialog open={dialog !== null} onOpenChange={open => { if (!open) setDialog(null); }}>
      {dialog && Body && (
        <DialogContent>
          <DialogHeader><DialogTitle>{titles[dialog]}</DialogTitle></DialogHeader>
          <Body />
        </DialogContent>
      )}
    </Dialog>
  );
}
