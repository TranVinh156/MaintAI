import { useMachineProfile } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { DescriptionList } from '@/components/common/DescriptionList';
import { Eyebrow } from '@/components/common/Eyebrow';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate, formatDateTime } from '@/lib/format';
import { backendMachineStatus, criticalityLabel, criticalityTone, workOrderCodeLabel } from '@/lib/status';

const ALERT_STATUS: Record<string, string> = {
  OPEN: 'Chưa tiếp nhận', ESCALATED: 'Đã chuyển cấp', ACKNOWLEDGED: 'Đã giao', IN_PROGRESS: 'Đang xử lý', RESOLVED: 'Đã đóng', FALSE_ALARM: 'Cảnh báo sai',
};

interface MachineProfileSheetProps {
  code: string | null;
  onClose: () => void;
  onEdit: () => void;
  onDecommission: () => void;
}

/** Hồ sơ máy: thông tin tài sản, công việc, cảnh báo, kế hoạch PM, lịch sử trạng thái. */
export function MachineProfileSheet({ code, onClose, onEdit, onDecommission }: MachineProfileSheetProps) {
  const { isAdmin, openWorkOrder } = useWorkspace();
  const { data: m, error } = useMachineProfile(code);
  const status = m ? backendMachineStatus[m.status] ?? { label: m.status, tone: 'neutral' as const } : null;

  return (
    <Sheet open={code !== null} onOpenChange={open => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-[620px]">
        <SheetHeader className="pb-4">
          <Eyebrow>{m?.area ?? ' '}</Eyebrow>
          <SheetTitle>{code}{m?.name ? ` · ${m.name}` : ''}</SheetTitle>
          <SheetDescription className="sr-only">Hồ sơ máy {code}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-5 px-4.5 pb-7 sm:px-7">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {!m ? <Skeleton className="h-60 w-full" /> : (
            <>
              <div className="flex flex-wrap gap-2">
                <ToneBadge tone={criticalityTone[m.criticality]}>{criticalityLabel[m.criticality]}</ToneBadge>
                {status && <ToneBadge tone={status.tone}>{status.label}</ToneBadge>}
                {m.decommissionedOn && <ToneBadge tone="neutral">Ngừng sử dụng từ {formatDate(m.decommissionedOn)}</ToneBadge>}
              </div>
              {isAdmin && !m.decommissionedOn && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={onEdit}>Sửa hồ sơ</Button>
                  <Button variant="destructive-outline" disabled={m.openAlerts + m.openWorkOrders > 0} onClick={onDecommission}
                    title={m.openAlerts + m.openWorkOrders > 0 ? 'Còn cảnh báo hoặc công việc đang mở' : undefined}>
                    Ngừng sử dụng
                  </Button>
                </div>
              )}
              <Tabs defaultValue="info" className="gap-4">
                <TabsList className="w-full">
                  <TabsTrigger value="info">Thông tin</TabsTrigger>
                  <TabsTrigger value="work">Công việc ({m.workOrders.length})</TabsTrigger>
                  <TabsTrigger value="alerts">Cảnh báo ({m.alerts.length})</TabsTrigger>
                  <TabsTrigger value="pm">PM ({m.pmPlans.length})</TabsTrigger>
                </TabsList>
                <TabsContent value="info" className="grid gap-4">
                  <DescriptionList items={[
                    { label: 'Hãng / model', value: [m.manufacturer, m.model].filter(Boolean).join(' · ') || '—' },
                    { label: 'Số serial', value: m.serialNo },
                    { label: 'Vị trí', value: m.locationNote },
                    { label: 'Đưa vào sử dụng', value: formatDate(m.commissionedOn) },
                    { label: 'Biến thể sản phẩm (AI4I)', value: m.machineType },
                    { label: 'Đổi trạng thái lúc', value: formatDateTime(m.statusChangedAt) },
                  ]} />
                  {m.notes && <p className="rounded-md border bg-background p-3 text-[13px] whitespace-pre-wrap">{m.notes}</p>}
                  <section className="grid gap-2">
                    <h3 className="text-sm font-semibold">Lịch sử trạng thái</h3>
                    <ul className="grid gap-1.5 text-xs">
                      {m.statusHistory.map((h, i) => (
                        <li key={i} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                          <span>{h.from ? `${backendMachineStatus[h.from]?.label ?? h.from} → ` : ''}<b>{backendMachineStatus[h.to]?.label ?? h.to}</b></span>
                          <span className="text-muted-foreground">{formatDateTime(h.at)} · {h.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                </TabsContent>
                <TabsContent value="work">
                  <ul className="grid gap-1.5 text-[13px]">
                    {m.workOrders.map(w => (
                      <li key={w.id}>
                        <button type="button" onClick={() => { onClose(); openWorkOrder(w.id); }}
                          className="grid w-full gap-1 rounded-md border bg-background px-3 py-2 text-left outline-none hover:border-foreground/30 focus-visible:ring-[3px] focus-visible:ring-ring">
                          <span className="flex flex-wrap items-center gap-2">
                            <b>{w.id}</b> {w.title}
                            <PriorityBadge priority={w.priority} size="sm" />
                            <StatusBadge status={workOrderCodeLabel[w.status] ?? 'Chờ tiếp nhận'} className="ml-auto" />
                          </span>
                          <span className="text-xs text-muted-foreground">{formatDateTime(w.createdAt)} · {w.assignee ?? 'Cả khu'}</span>
                        </button>
                      </li>
                    ))}
                    {m.workOrders.length === 0 && <li className="text-muted-foreground">Chưa có công việc.</li>}
                  </ul>
                </TabsContent>
                <TabsContent value="alerts">
                  <ul className="grid gap-1.5 text-[13px]">
                    {m.alerts.map(a => (
                      <li key={a.id} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                        <span><b>{a.id}</b> · {a.failureType ?? a.kind}{a.peakRisk !== null ? ` · rủi ro ${Math.round(a.peakRisk * 100)}%` : ''}</span>
                        <span className="text-muted-foreground">{ALERT_STATUS[a.status] ?? a.status} · {formatDateTime(a.openedAt)}</span>
                      </li>
                    ))}
                    {m.alerts.length === 0 && <li className="text-muted-foreground">Chưa có cảnh báo.</li>}
                  </ul>
                </TabsContent>
                <TabsContent value="pm">
                  <ul className="grid gap-1.5 text-[13px]">
                    {m.pmPlans.map(p => (
                      <li key={p.id} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                        <span><b>{p.title}</b> · mỗi {p.intervalDays} ngày · {p.templateCode}</span>
                        <span className="text-muted-foreground">Kỳ tới: {formatDate(p.nextDueOn)}</span>
                      </li>
                    ))}
                    {m.pmPlans.length === 0 && <li className="text-muted-foreground">Chưa có kế hoạch bảo trì định kỳ.</li>}
                  </ul>
                </TabsContent>
              </Tabs>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
