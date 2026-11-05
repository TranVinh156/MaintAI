import { ArrowRight, Bell } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { MachineStatusDot } from '@/components/common/MachineStatusDot';
import { PageHeader } from '@/components/common/PageHeader';
import { Stat } from '@/components/common/Stat';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { MachineStatus } from '@/domain';
import { ALL_AREAS, AREAS } from '@/lib/constants';
import { alertPredictionLabel, formatRisk, machineStatusLabel } from '@/lib/status';
import { cn } from '@/lib/utils';
import { CurrentShiftPanel } from './CurrentShiftPanel';

const LEGEND: MachineStatus[] = ['active', 'abnormal', 'off-hours', 'degraded', 'no-data'];

function MachineMap() {
  const { machines, filteredMachines, filterArea, setMachine } = useWorkspace();
  const visibleAreas = AREAS.filter(a => filterArea === ALL_AREAS || a === filterArea);
  const count = (status: MachineStatus) => filteredMachines.filter(m => m.status === status).length;

  return (
    <Card>
      <CardHeader className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="shrink-0">
          <CardTitle>Sơ đồ thiết bị</CardTitle>
          <CardDescription>{filterArea === ALL_AREAS ? 'Toàn bộ 4 khu sản xuất' : `Thiết bị thuộc ${filterArea}`}</CardDescription>
        </div>
        <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground sm:justify-end">
          {LEGEND.map(status => (
            <li key={status} className="inline-flex items-center gap-1.5"><MachineStatusDot status={status} />{machineStatusLabel[status]}</li>
          ))}
        </ul>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 sm:gap-4">
          <Stat label="Tổng số máy" value={filteredMachines.length} />
          <Stat label="Đang hoạt động" value={count('active')} tone="success" />
          <Stat label="Bất thường" value={count('abnormal')} tone="danger" />
          <Stat label="Ngoài giờ" value={count('off-hours')} tone="muted" />
        </div>
        <div className={cn('grid gap-3.5', filterArea === ALL_AREAS ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1')}>
          {visibleAreas.map(area => (
            <Card key={area} variant="inset" className="min-w-0 gap-3 px-3.75 py-3.75">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">{area}</h3>
                <span className="text-xs text-muted-foreground">{machines.filter(m => m.area === area).length} máy</span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(52px,1fr))] gap-1.5">
                {filteredMachines.filter(m => m.area === area).map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMachine(m)}
                    aria-label={`${m.id}, ${m.area}, ${machineStatusLabel[m.status]}`}
                    className="grid h-12.5 min-w-0 grid-rows-[11px_1fr] items-center justify-items-center rounded-sm border bg-background pt-1.5 text-[11px] font-medium tracking-[-.2px] whitespace-nowrap transition-colors outline-none hover:border-foreground/35 hover:bg-card focus-visible:ring-[3px] focus-visible:ring-ring"
                  >
                    <MachineStatusDot status={m.status} className="size-2.25" />
                    <span>{m.id}</span>
                  </button>
                ))}
              </div>
            </Card>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function RecentAlerts() {
  const { alerts, filterArea, openAlert, go } = useWorkspace();
  const recent = alerts.filter(a => filterArea === ALL_AREAS || a.area === filterArea).slice(0, 6);
  return (
    <Card className="min-h-105 md:min-h-0">
      <CardHeader>
        <CardTitle>Cảnh báo cần chú ý</CardTitle>
        <CardDescription>Mới nhất trước</CardDescription>
        <CardAction><Bell className="size-4.5 text-muted-foreground" /></CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3.5">
        <ul className="grid flex-1 content-start gap-2">
          {recent.map(a => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => openAlert(a.id)}
                className="grid w-full gap-2 rounded-lg border border-transparent bg-background px-3.5 py-3 text-left transition-colors outline-none hover:border-border focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                <span className="flex flex-wrap items-center gap-2.5">
                  <b className="text-sm">{a.machineId}</b>
                  <span className="text-xs text-muted-foreground">{a.area}</span>
                  <time className="ml-auto text-xs text-muted-foreground">{a.detectedAt}</time>
                </span>
                <span className="flex flex-wrap items-center gap-2.5">
                  <strong className="text-sm font-semibold text-destructive">{alertPredictionLabel(a)}</strong>
                  <span className="text-xs text-muted-foreground">Rủi ro {formatRisk(a.riskScore)}</span>
                  {a.status === 'pending' && <Badge variant="warning" size="sm">Chờ tiếp nhận</Badge>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <Button variant="outline" className="w-full" onClick={() => go('alerts', '/truong-ca/canh-bao')}>
          Xem danh sách cảnh báo <ArrowRight />
        </Button>
      </CardContent>
    </Card>
  );
}

export function OverviewPage() {
  const { filterArea, setFilterArea } = useWorkspace();
  return (
    <>
      <PageHeader
        eyebrow="Vận hành nhà máy"
        title="Tổng quan nhà máy"
        description="Sơ đồ thiết bị và cảnh báo vận hành."
        actions={<AreaSelect value={filterArea} onChange={setFilterArea} />}
      />
      <CurrentShiftPanel />
      <div className="grid items-stretch gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,370px)] xl:gap-5">
        <MachineMap />
        <RecentAlerts />
      </div>
    </>
  );
}
