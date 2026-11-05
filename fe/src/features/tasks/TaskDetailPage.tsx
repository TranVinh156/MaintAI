import { BookOpen, ChevronRight, ClipboardCheck, Timer } from 'lucide-react';
import { useWorkOrderDetail } from '@/app/management';
import { useWorkspace, type DetailTab } from '@/app/workspace';
import { BackButton } from '@/components/common/BackButton';
import { ChecklistItem } from '@/components/common/ChecklistItem';
import { Field } from '@/components/common/Field';
import { PageHeader } from '@/components/common/PageHeader';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { SkillBadge } from '@/components/common/SkillBadge';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { LaborPanel } from '@/features/shared/LaborPanel';
import { NoSelection } from '@/features/shared/NoSelection';
import { PartsPanel } from '@/features/shared/PartsPanel';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { WorkOrderHistory } from '@/features/shared/WorkOrderHistory';
import { ADDITIONAL_INSTRUCTION_ID } from '@/lib/constants';
import { formatDateTime } from '@/lib/format';
import { isOverdue, originLabel } from '@/lib/status';
import { cn } from '@/lib/utils';
import { MaintenanceBrief } from './MaintenanceBrief';

function ChecklistPanel() {
  const { currentOrder, checked, toggleChecked, result, setResult, setDialog } = useWorkspace();
  if (!currentOrder) return null;
  const editable = currentOrder.status === 'Đang xử lý';
  const extra = currentOrder.additionalInstructions?.trim();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Checklist kiểm tra</CardTitle>
        <CardDescription>Tích các mục sau khi kiểm tra thực tế.</CardDescription>
        <CardAction><StatusBadge status={currentOrder.status} /></CardAction>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-1">
          {/* Yêu cầu bổ sung của trưởng ca hiển thị như một mục checklist cần xác nhận. */}
          {extra && (
            <ChecklistItem highlighted label={extra} checked={checked.includes(ADDITIONAL_INSTRUCTION_ID)} disabled={!editable} onCheckedChange={v => toggleChecked(ADDITIONAL_INSTRUCTION_ID, v)} />
          )}
          {currentOrder.checklist.map(item => (
            <ChecklistItem key={item.id} label={item.label} checked={checked.includes(item.id)} disabled={!editable} onCheckedChange={v => toggleChecked(item.id, v)} />
          ))}
        </div>
        <Field label="Kết quả kiểm tra thực tế" htmlFor="inspection-result">
          <Textarea id="inspection-result" value={result} disabled={!editable} onChange={e => setResult(e.target.value)} placeholder="Ghi nhận tình trạng thực tế và thao tác đã thực hiện…" />
        </Field>
        {editable && (
          <div className="flex flex-col items-center justify-center gap-3 border-t pt-4.5 sm:flex-row">
            <Button className="w-full max-w-80 sm:w-auto sm:min-w-52" onClick={() => setDialog('finish')}>Hoàn tất kiểm tra</Button>
            <Button variant="outline" className="w-full max-w-80 sm:w-auto sm:min-w-52" onClick={() => setDialog('false')}>Đánh dấu cảnh báo sai</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** wide: panel nằm trên/thay cho checklist (một cột). Ngược lại: cột phụ bên phải. */
function TaskInfoPanel({ wide }: { wide: boolean }) {
  const { currentOrder, acknowledge, userId } = useWorkspace();
  if (!currentOrder) return null;
  // D1: việc giao đích danh cho người khác thì không tiếp nhận được.
  const namedToOther = currentOrder.status === 'Chờ tiếp nhận' && Boolean(currentOrder.assigneeId) && currentOrder.assigneeId !== userId;
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center gap-3">
        <CardTitle>Thông tin công việc</CardTitle>
        <StatusBadge status={currentOrder.status} />
        <PriorityBadge priority={currentOrder.priority} />
        {isOverdue(currentOrder) && <ToneBadge tone="danger">Quá hạn</ToneBadge>}
      </CardHeader>
      <CardContent className={cn('grid gap-3', wide && 'md:grid-cols-2 md:items-center md:gap-4.5')}>
        <div className="flex min-h-11 items-center justify-between gap-4.5 md:justify-start">
          <b className="text-[15px]">{currentOrder.machineId}</b>
          {currentOrder.status === 'Chờ tiếp nhận'
            ? <Button className="px-6 font-semibold" disabled={namedToOther} onClick={acknowledge}>{namedToOther ? `Đã giao cho ${currentOrder.assignee}` : 'Tiếp nhận'}</Button>
            : <Button variant="secondary" className="px-6" disabled>Đã tiếp nhận</Button>}
        </div>
        <div className="grid gap-1.5 rounded-lg border bg-background px-4 py-3 text-[13px]">
          <span>{currentOrder.origin ? originLabel[currentOrder.origin] : 'Từ cảnh báo'}{currentOrder.alertId ? ` · ${currentOrder.alertId}` : ''}</span>
          <span className="text-muted-foreground">
            Người nhận: {currentOrder.assignee ?? `cả ${currentOrder.area}`}{currentOrder.dueAtIso ? ` · Hạn ${formatDateTime(currentOrder.dueAtIso)}` : ''}
          </span>
          {currentOrder.requiredSkills && currentOrder.requiredSkills.length > 0 && (
            <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Cần chứng chỉ:{currentOrder.requiredSkills.map(sk => <SkillBadge key={sk.code} skill={sk} />)}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Giờ công, phụ tùng, lịch sử của lệnh (V005/V007). */
function RecordsPanel() {
  const { currentOrder, userId } = useWorkspace();
  const detail = useWorkOrderDetail(currentOrder?.id ?? null);
  if (!currentOrder) return null;
  const mineInProgress = currentOrder.assigneeId === userId && currentOrder.status !== 'Chờ tiếp nhận' && currentOrder.status !== 'Đã huỷ';
  return (
    <RequiresApi>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="grid gap-5">
          <LaborPanel detail={detail} canLog={mineInProgress} mobileCompact />
          <PartsPanel detail={detail} canIssue={mineInProgress && currentOrder.status === 'Đang xử lý'} />
        </div>
        <WorkOrderHistory events={detail.events} />
      </div>
    </RequiresApi>
  );
}

export function TaskDetailPage() {
  const { currentOrder, openMachine, go, detailTab, setDetailTab } = useWorkspace();
  if (!currentOrder) return <NoSelection />;

  // Chưa tiếp nhận: chỉ hiện thông tin + nút Tiếp nhận. Tab checklist: một cột, thông tin ở trên.
  // Tab hướng dẫn: hai cột, thông tin ở cột phụ.
  const awaiting = currentOrder.status === 'Chờ tiếp nhận';
  const twoColumn = !awaiting && detailTab === 'brief' && Boolean(currentOrder.alertId);

  return (
    <>
      <BackButton label="Danh sách việc" onClick={() => go('tasks', '/ky-thuat-vien/cong-viec')} />
      <PageHeader
        title={currentOrder.title}
        description={<>
          <Button variant="link" size="sm" className="font-semibold text-foreground" onClick={() => openMachine(currentOrder.machineId)}>
            {currentOrder.machineId}<ChevronRight className="size-3.5" />
          </Button>
          <span> · {currentOrder.area} · {currentOrder.id}</span>
        </>}
      />
      <Tabs value={detailTab} onValueChange={v => setDetailTab(v as DetailTab)} className="gap-0">
        <TabsList className="mb-4.5 grid w-full grid-cols-2 gap-1.5 sm:inline-flex sm:w-fit sm:grid-cols-none">
          <TabsTrigger className="h-auto min-h-9.5 w-full min-w-0 justify-start whitespace-normal px-2 py-2 text-left leading-tight sm:h-9.5 sm:w-auto sm:flex-none sm:justify-center sm:whitespace-nowrap sm:px-4 sm:text-center" value="checklist"><ClipboardCheck />Checklist</TabsTrigger>
          {currentOrder.alertId && <TabsTrigger className="h-auto min-h-9.5 w-full min-w-0 justify-start whitespace-normal px-2 py-2 text-left leading-tight sm:h-9.5 sm:w-auto sm:flex-none sm:justify-center sm:whitespace-nowrap sm:px-4 sm:text-center" value="brief"><BookOpen />Hướng dẫn bảo trì</TabsTrigger>}
          <TabsTrigger className={cn(
            'h-auto min-h-9.5 w-full min-w-0 justify-start whitespace-normal px-2 py-2 text-left leading-tight sm:h-9.5 sm:w-auto sm:flex-none sm:justify-center sm:whitespace-nowrap sm:px-4 sm:text-center',
            currentOrder.alertId ? 'col-span-2 sm:col-span-1' : 'col-span-1',
          )} value="records"><Timer />Giờ công &amp; phụ tùng</TabsTrigger>
        </TabsList>
        {awaiting ? (
          <TaskInfoPanel wide />
        ) : (
          <div className={cn('grid items-start gap-5', twoColumn && 'lg:grid-cols-[minmax(0,1fr)_310px] xl:grid-cols-[minmax(0,1fr)_350px]')}>
            {!twoColumn && <TaskInfoPanel wide />}
            <TabsContent value="checklist"><ChecklistPanel /></TabsContent>
            <TabsContent value="brief"><Card><CardContent><MaintenanceBrief /></CardContent></Card></TabsContent>
            <TabsContent value="records"><RecordsPanel /></TabsContent>
            {twoColumn && <TaskInfoPanel wide={false} />}
          </div>
        )}
      </Tabs>
    </>
  );
}
