import { ArrowRight } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Stat } from '@/components/common/Stat';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { MachineStatus } from '@/domain';
import { ALL_AREAS } from '@/lib/constants';
import { alertPredictionLabel, formatRisk } from '@/lib/status';
import { cn } from '@/lib/utils';
import { CurrentShiftPanel } from './CurrentShiftPanel';
import { MachineMap } from './MachineMap';

/** Số máy theo trạng thái trong phạm vi khu đang chọn. */
function MachineStats({ className }: { className?: string }) {
  const { machines, filterArea } = useWorkspace();
  const scope = machines.filter(m => filterArea === ALL_AREAS || m.area === filterArea);
  const count = (status: MachineStatus) => scope.filter(m => m.status === status).length;
  return (
    <Card className={cn('gap-2.5 py-3.5 sm:gap-2.5 sm:py-3.5', className)}>
      <CardHeader className="flex-none">
        <CardTitle>Tình trạng máy <span className="text-xs font-normal text-muted-foreground">· {filterArea === ALL_AREAS ? 'toàn xưởng' : filterArea}</span></CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-4 gap-x-3 gap-y-2.5 lg:grid-cols-2">
        <Stat label="Tổng số máy" value={scope.length} />
        <Stat label="Hoạt động" value={count('active')} tone="success" />
        <Stat label="Bất thường" value={count('abnormal')} tone="danger" />
        <Stat label="Ngoài giờ" value={count('off-hours')} tone="muted" />
      </CardContent>
    </Card>
  );
}

/** Cảnh báo mới nhất trong phạm vi khu đang chọn; danh sách tự cuộn bên trong thẻ. */
function RecentAlerts({ className }: { className?: string }) {
  const { alerts, filterArea, openAlert, go } = useWorkspace();
  const recent = alerts.filter(a => filterArea === ALL_AREAS || a.area === filterArea).slice(0, 20);
  return (
    <Card className={cn('gap-2.5 py-3.5 sm:gap-2.5 sm:py-3.5', className)}>
      <CardHeader className="flex-none">
        <CardTitle>Cảnh báo cần chú ý <span className="text-xs font-normal text-muted-foreground">· mới nhất trước</span></CardTitle>
        <CardAction>
          <Button variant="link" size="xs" onClick={() => go('alerts', '/truong-ca/canh-bao')}>Tất cả <ArrowRight /></Button>
        </CardAction>
      </CardHeader>
      <CardContent className="min-h-0 flex-1 overflow-y-auto">
        {recent.length === 0 ? <p className="text-[13px] text-muted-foreground">Không có cảnh báo.</p> : (
          <ul className="grid gap-1.5">
            {recent.map(a => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => openAlert(a.id)}
                  className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-md border border-transparent bg-background px-3 py-2 text-left text-xs transition-colors outline-none hover:border-border focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  <b className="text-[13px]">{a.machineId}</b>
                  <strong className="font-semibold text-destructive">{alertPredictionLabel(a)}</strong>
                  <span className="text-muted-foreground">Rủi ro {formatRisk(a.riskScore)}</span>
                  {a.status === 'pending' && <Badge variant="warning" size="sm">Chờ tiếp nhận</Badge>}
                  <time className="ml-auto text-muted-foreground">{a.detectedAt}</time>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Từ lg: cả trang gói trong một màn hình — sơ đồ mặt bằng chiếm phần lớn ở giữa, dải dưới cao cố định chứa số liệu,
 * ca trực và cảnh báo (tự cuộn bên trong). 11rem = topbar 64px + đệm trên/dưới của <main> (28 + 32) + tiêu đề gọn ~54px.
 * Dưới lg: xếp dọc, cuộn trang bình thường.
 */
export function OverviewPage() {
  const { filterArea, setFilterArea } = useWorkspace();
  return (
    <>
      <PageHeader compact title="Tổng quan nhà máy" actions={<AreaSelect value={filterArea} onChange={setFilterArea} />} />
      <div className="grid gap-3.5 lg:h-[calc(100dvh-11.25rem)] lg:min-h-135 lg:grid-rows-[minmax(0,1fr)_11rem] lg:gap-4">
        <MachineMap />
        <div className="grid min-h-0 gap-3.5 lg:flex lg:gap-4">
          <MachineStats className="lg:w-60 lg:flex-none" />
          <CurrentShiftPanel className="lg:min-w-0 lg:flex-[1.2]" />
          <RecentAlerts className="max-lg:max-h-96 lg:min-w-0 lg:flex-1" />
        </div>
      </div>
    </>
  );
}
