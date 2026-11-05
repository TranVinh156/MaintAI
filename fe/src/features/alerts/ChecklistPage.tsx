import { CheckCircle2 } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { BackButton } from '@/components/common/BackButton';
import { ChecklistItem } from '@/components/common/ChecklistItem';
import { Field } from '@/components/common/Field';
import { PageHeader } from '@/components/common/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Priority } from '@/domain';
import { apiConfigured } from '@/api';
import { AssigneePicker } from '@/features/shared/AssigneePicker';
import { NoSelection } from '@/features/shared/NoSelection';
import { areaCodeOf, AREAS } from '@/lib/constants';
import { priorityLabel, statusLabel } from '@/lib/status';
import { referenceExamples } from '@/mocks/demo-data';

export function ChecklistPage() {
  const {
    currentAlert, currentAssignment, assignmentLocked, go,
    checklistOptions, checked, toggleChecked, additionalInstructions, setAdditionalInstructions,
    areaToAssign, setAreaToAssign, setDialog, setReferenceDocument,
    assigneeToAssign, setAssigneeToAssign, priorityToAssign, setPriorityToAssign,
  } = useWorkspace();
  if (!currentAlert) return <NoSelection />;

  return (
    <>
      <BackButton label="Chi tiết cảnh báo" onClick={() => go('alert-detail', `/truong-ca/canh-bao/${currentAlert.id}`)} />
      <PageHeader
        title={currentAssignment ? 'Checklist đã giao' : 'Checklist gợi ý'}
        description={`${currentAlert.machineId} · ${currentAlert.area} · ${assignmentLocked ? 'Xem lại nội dung checklist đã chốt.' : 'Rà soát các hạng mục trước khi giao việc.'}`}
      />

      {assignmentLocked && (
        <Alert variant="success" role="status" className="mb-4.5">
          <CheckCircle2 />
          {currentAssignment ? (
            <>
              <AlertTitle>Checklist đã được giao</AlertTitle>
              <AlertDescription>Công việc {currentAssignment.id} đã giao cho {currentAssignment.area}.</AlertDescription>
            </>
          ) : (
            <AlertTitle>Cảnh báo đang ở trạng thái {statusLabel(currentAlert.status)}.</AlertTitle>
          )}
        </Alert>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_310px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader>
            <CardTitle>Checklist kiểm tra</CardTitle>
            <CardDescription>{assignmentLocked ? 'Các hạng mục đã chốt cho công việc này.' : 'Chọn các hạng mục muốn giao cho khu phụ trách.'}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="grid gap-1">
              {checklistOptions.map(({ id, label }) => (
                <ChecklistItem key={id} label={label} checked={checked.includes(id)} disabled={assignmentLocked} onCheckedChange={v => toggleChecked(id, v)} />
              ))}
            </div>
            <Field label="Yêu cầu bổ sung" htmlFor="additional-instructions">
              <Textarea
                id="additional-instructions"
                disabled={assignmentLocked}
                value={additionalInstructions}
                onChange={e => setAdditionalInstructions(e.target.value)}
                placeholder="Ghi yêu cầu riêng cho khu nếu checklist gợi ý cần điều chỉnh…"
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Nguồn tham khảo</CardTitle>
            <CardDescription>Sổ tay máy CNC · Mục 4.2 · Kiểm tra dụng cụ</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p className="text-sm leading-normal">Đối chiếu độ mòn dụng cụ và dấu hiệu bất thường. Xác nhận thông số trước khi thay thế.</p>
            <Button variant="outline" className="w-full" onClick={() => setReferenceDocument(referenceExamples['rec-1'])}>Mở đoạn trích tài liệu</Button>
            <Field label="Khu xử lý" htmlFor="assign-area" className="mt-2">
              <Select value={areaToAssign} onValueChange={v => { setAreaToAssign(v); setAssigneeToAssign(null); }} disabled={assignmentLocked}>
                <SelectTrigger id="assign-area" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{AREAS.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {!assignmentLocked && apiConfigured && (
              <>
                <Field label="Ưu tiên" htmlFor="assign-priority">
                  <ToggleGroup id="assign-priority" type="single" variant="chip" spacing={2} value={String(priorityToAssign)}
                    onValueChange={v => v && setPriorityToAssign(Number(v) as Priority)}>
                    {([1, 2, 3] as Priority[]).map(p => <ToggleGroupItem key={p} value={String(p)}>{priorityLabel[p]}</ToggleGroupItem>)}
                  </ToggleGroup>
                </Field>
                <Field label="Giao cho" htmlFor="assign-person">
                  <div id="assign-person">
                    <AssigneePicker source={{ kind: 'alert', code: currentAlert.id }} area={areaCodeOf(areaToAssign)} value={assigneeToAssign} onChange={setAssigneeToAssign} />
                  </div>
                </Field>
              </>
            )}
            {currentAssignment && (
              <Button variant="outline" className="w-full" disabled><CheckCircle2 />Đã giao {currentAssignment.id} cho {currentAssignment.area}</Button>
            )}
            {!assignmentLocked && (
              <Button className="w-full" disabled={checked.length === 0} onClick={() => setDialog('assign')}>Xác nhận checklist</Button>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
