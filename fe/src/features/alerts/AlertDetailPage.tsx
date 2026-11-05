import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { BackButton } from '@/components/common/BackButton';
import { Eyebrow } from '@/components/common/Eyebrow';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { alertPredictionLabel, formatRisk, isDisconnected, statusLabel } from '@/lib/status';
import { NoSelection } from '@/features/shared/NoSelection';

const TRACE = [
  ['Trạng thái dữ liệu', 'Dữ liệu đầu vào hợp lệ'],
  ['Mô hình', 'AI4I-ML v1.0'],
  ['Chính sách cảnh báo', 'Ngưỡng rủi ro đang áp dụng'],
] as const;

export function AlertDetailPage() {
  const { currentAlert, currentAssignment, assignmentLocked, go, openChecklist, setDialog } = useWorkspace();
  if (!currentAlert) return <NoSelection />;

  return (
    <>
      <BackButton label="Quay lại cảnh báo" onClick={() => go('alerts', '/truong-ca/canh-bao')} />
      <PageHeader
        title={`Chi tiết cảnh báo · ${currentAlert.machineId}`}
        description={`${currentAlert.id} · ${currentAlert.area} · Phát hiện ${currentAlert.detectedAt}`}
      />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_310px] xl:grid-cols-[minmax(0,1fr)_350px]">
        <Card>
          <CardContent className="grid gap-1">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Eyebrow>Dự đoán mô hình</Eyebrow>
                <h2 className="my-1 text-[23px] font-semibold text-destructive">{alertPredictionLabel(currentAlert)}</h2>
              </div>
              <StatusBadge status={currentAlert.status} />
            </div>
            <div className="flex items-baseline gap-3 pt-4 pb-2">
              <span className="text-sm text-muted-foreground">Điểm rủi ro</span>
              <strong className="text-[34px] font-bold tracking-[-1.2px]">{formatRisk(currentAlert.riskScore)}</strong>
            </div>
            {currentAlert.failureType && !isDisconnected(currentAlert) && (
              <p className="text-xs text-muted-foreground">Gợi ý loại hỏng: {currentAlert.failureType}</p>
            )}
            <h3 className="mt-4.5 mb-2 text-[15px] font-semibold">Yếu tố ảnh hưởng</h3>
            <ul className="grid list-disc gap-2 pl-5 text-sm leading-normal">
              {currentAlert.causeFactors.map(f => <li key={f}>{f}</li>)}
            </ul>
            <dl className="mt-5.5 grid gap-x-2.5 gap-y-1 rounded-lg border bg-background p-3.75 text-[13px] sm:grid-cols-[180px_1fr] sm:gap-y-2.5">
              {TRACE.map(([term, value]) => (
                <div key={term} className="contents">
                  <dt className="text-muted-foreground">{term}</dt>
                  <dd className="mb-1.5 font-medium sm:mb-0">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Xử lý cảnh báo</CardTitle></CardHeader>
          <CardContent className="grid gap-3">
            {assignmentLocked && (
              <Alert variant="success" role="status">
                <CheckCircle2 />
                <AlertTitle>{currentAssignment ? 'Việc đã được giao' : 'Cảnh báo đã được xử lý'}</AlertTitle>
                <AlertDescription>
                  {currentAssignment
                    ? `${currentAssignment.id} · ${currentAssignment.area}`
                    : `${currentAlert.assignedArea ?? currentAlert.area} · ${statusLabel(currentAlert.status)}`}
                </AlertDescription>
              </Alert>
            )}
            <Button variant={assignmentLocked ? 'outline' : 'default'} className="w-full" onClick={openChecklist}>
              {currentAssignment ? 'Xem checklist đã giao' : assignmentLocked ? 'Xem trạng thái cảnh báo' : 'Xem checklist gợi ý'}
              <ArrowRight />
            </Button>
            {!assignmentLocked && (
              <Button variant="destructive-outline" className="w-full" onClick={() => setDialog('escalate')}>Chuyển cấp cảnh báo</Button>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
