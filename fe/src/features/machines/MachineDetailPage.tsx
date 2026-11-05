import { useState } from 'react';
import { ArrowRight, MapPin, Plus, Server } from 'lucide-react';
import { apiConfigured } from '@/api';
import { useMachineAdmin } from '@/app/management';
import { useWorkspace, type MachineTab } from '@/app/workspace';
import { BackButton } from '@/components/common/BackButton';
import { DescriptionList } from '@/components/common/DescriptionList';
import { EmptyState } from '@/components/common/EmptyState';
import { MachineStatusDot } from '@/components/common/MachineStatusDot';
import { PageHeader } from '@/components/common/PageHeader';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { ProgressBar } from '@/components/common/ProgressBar';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Machine, MachineProfile } from '@/domain';
import { buildAreaGrid, machineSeq, planOf, positionLabel } from '@/lib/factory-layout';
import { formatDate, formatDateTime } from '@/lib/format';
import { OPEN_WORK_ORDER, backendMachineStatus, criticalityLabel, criticalityTone, formatRisk, machineStatusLabel, workOrderCodeLabel } from '@/lib/status';
import { cn } from '@/lib/utils';
import { CreateWorkOrderDialog } from './CreateWorkOrderDialog';
import { MachineFormDialog } from './MachineFormDialog';

const ALERT_STATUS: Record<string, string> = {
  OPEN: 'Chưa tiếp nhận', ESCALATED: 'Đã chuyển cấp', ACKNOWLEDGED: 'Đã giao', IN_PROGRESS: 'Đang xử lý', RESOLVED: 'Đã đóng', FALSE_ALARM: 'Cảnh báo sai',
};

const sensorRows = (m: Machine) => [
  ['Nhiệt độ khí', m.sensor.airTemperature.toFixed(1), 'K'],
  ['Nhiệt độ quy trình', m.sensor.processTemperature.toFixed(1), 'K'],
  ['Tốc độ quay', String(m.sensor.rotationalSpeed), 'vòng/phút'],
  ['Mô-men xoắn', m.sensor.torque.toFixed(1), 'Nm'],
  ['Độ mòn dụng cụ', String(m.sensor.toolWear), 'phút'],
] as const;

/** Sơ đồ khu thu nhỏ: máy đang xem được tô sáng; bấm máy khác để chuyển sang máy đó. */
function AreaMiniMap({ machine, machines, onOpen }: { machine: Pick<Machine, 'id' | 'area'>; machines: Machine[]; onOpen: (code: string) => void }) {
  const plan = planOf(machine.area);
  if (!plan) return null;
  const grid = buildAreaGrid(plan, machines);
  const edge = (text: string) => <p className="text-center text-[10px] text-muted-foreground">{text}</p>;
  return (
    <div className="grid gap-1.5 rounded-lg border-2 bg-background p-2.5">
      {edge(plan.side === 'north' ? 'Tường hậu' : 'Cửa khu · lối xe nâng')}
      {grid.rows.map(row => (
        <div key={row.bay} className="flex items-center gap-1">
          <span className="w-5 flex-none text-[10px] text-muted-foreground">D{row.bay}</span>
          {row.cells.map((m, i) => m ? (
            <button
              key={m.id}
              type="button"
              onClick={() => onOpen(m.id)}
              aria-current={m.id === machine.id ? 'true' : undefined}
              aria-label={`${m.id}, ${positionLabel(m)}, ${machineStatusLabel[m.status]}`}
              title={m.id}
              className={cn(
                'flex h-9 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-sm border text-[10px] font-medium transition-colors outline-none hover:border-foreground/35 focus-visible:ring-[3px] focus-visible:ring-ring',
                m.id === machine.id ? 'border-primary bg-sidebar-primary text-sidebar-primary-foreground' : 'bg-card',
              )}
            >
              <MachineStatusDot status={m.status} className="size-1.75" />
              {machineSeq(m.id)}
            </button>
          ) : <span key={`e-${i}`} aria-hidden className="h-9 min-w-0 flex-1 basis-0 rounded-sm border border-dashed" />)}
        </div>
      ))}
      {edge(plan.side === 'north' ? 'Cửa khu · lối xe nâng' : 'Tường hậu')}
    </div>
  );
}

/** Tab Giám sát: kết quả dự đoán, cảm biến trực tiếp, vị trí trên mặt bằng, lịch sử trạng thái. */
function MonitorTab({ live, profile, code }: { live: Machine | undefined; profile: MachineProfile | null; code: string }) {
  const { machines, role, openMachine, machineTab, setFilterArea, go } = useWorkspace();
  const area = live?.area ?? profile?.area ?? '';
  const bay = live?.bay ?? profile?.bay ?? null;
  const slot = live?.slot ?? profile?.slot ?? null;
  const plan = planOf(area);
  const showArea = () => { setFilterArea(area); go('overview', '/truong-ca/tong-quan'); };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
      <div className="grid gap-5">
        {live ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Kết quả dự đoán</CardTitle>
                <CardDescription>Nhận lúc {live.receivedAt} · nguồn {live.modelVersion}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Dự đoán</span>
                  <strong className={cn('text-xl font-semibold', live.prediction === 'Hỏng hóc' && 'text-destructive')}>{live.prediction}</strong>
                </div>
                <div className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Điểm rủi ro</span>
                  <strong className={cn('text-xl font-semibold', live.status === 'abnormal' && 'text-destructive')}>{formatRisk(live.riskScore)}</strong>
                </div>
                <div className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Gợi ý loại hỏng</span>
                  <strong className="text-xl font-semibold">{live.failureType ?? '—'}</strong>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Thông số cảm biến</CardTitle>
                <CardDescription>Bản ghi mới nhất</CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
                  {sensorRows(live).map(([label, value, unit]) => (
                    <div key={label} className="grid gap-1.5 rounded-md border bg-background p-3">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="text-lg font-semibold tracking-[-.3px]">{value} <span className="text-xs font-normal text-muted-foreground">{unit}</span></dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </>
        ) : (
          <Card><CardContent><EmptyState icon={<Server />} title="Không có dữ liệu trực tiếp" description="Máy đã ngừng sử dụng hoặc chưa gửi bản ghi cảm biến." /></CardContent></Card>
        )}
        {profile && (
          <Card>
            <CardHeader><CardTitle>Lịch sử trạng thái</CardTitle></CardHeader>
            <CardContent>
              {profile.statusHistory.length === 0 ? <p className="text-[13px] text-muted-foreground">Chưa có thay đổi trạng thái.</p> : (
                <ul className="grid gap-1.5 text-xs">
                  {profile.statusHistory.map((h, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                      <span>{h.from ? `${backendMachineStatus[h.from]?.label ?? h.from} → ` : ''}<b>{backendMachineStatus[h.to]?.label ?? h.to}</b></span>
                      <span className="text-muted-foreground">{formatDateTime(h.at)} · {h.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Vị trí trên mặt bằng</CardTitle>
          <CardDescription>{area}{plan ? ` · ${plan.process}` : ''}</CardDescription>
          {role === 'supervisor' && <CardAction><Button variant="link" size="xs" onClick={showArea}><MapPin />Xem khu</Button></CardAction>}
        </CardHeader>
        <CardContent className="grid gap-4">
          <AreaMiniMap machine={{ id: code, area }} machines={machines} onOpen={c => openMachine(c, machineTab)} />
          <DescriptionList items={[
            { label: 'Dãy', value: bay ? `Dãy ${bay}${bay === 1 ? ' (sát lối xe nâng)' : ''}` : 'Chưa xếp' },
            { label: 'Vị trí trong dãy', value: slot ? `Vị trí ${slot} tính từ dock` : 'Chưa xếp' },
          ]} />
        </CardContent>
      </Card>
    </div>
  );
}

/** Tab Công việc: lịch sử + việc đang mở của máy; nơi DUY NHẤT tạo công việc thủ công. */
function WorkTab({ profile, onCreate }: { profile: MachineProfile; onCreate?: () => void }) {
  const { orders, openWorkOrder } = useWorkspace();
  return (
    <TableCard>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-base font-semibold">Công việc của máy</h2>
          <p className="text-xs text-muted-foreground">{profile.openWorkOrders} việc đang mở · 20 việc gần nhất</p>
        </div>
        {onCreate && <Button onClick={onCreate}><Plus />Tạo công việc</Button>}
      </div>
      {profile.workOrders.length === 0 ? <EmptyState title="Chưa có công việc" description={onCreate ? 'Bấm "Tạo công việc" để giao việc cho máy này.' : undefined} /> : (
        <Table className="min-w-200">
          <TableHeader>
            <TableRow>
              <TableHead>Mã</TableHead>
              <TableHead>Công việc</TableHead>
              <TableHead>Người nhận</TableHead>
              <TableHead>Ưu tiên</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead>Tiến độ</TableHead>
              <TableHead>Tạo lúc</TableHead>
              <TableHead><span className="sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {profile.workOrders.map(w => {
              const status = workOrderCodeLabel[w.status] ?? 'Chờ tiếp nhận';
              const full = orders.find(o => o.id === w.id);
              const total = full?.checklist.length ?? 0;
              const open = OPEN_WORK_ORDER.includes(status);
              const done = open ? full?.checklist.filter(c => c.completed).length ?? 0 : total;
              return (
                <TableRow key={w.id}>
                  <TableCell className="font-semibold">{w.id}</TableCell>
                  <TableCell>{w.title}</TableCell>
                  <TableCell>{w.assignee ?? <span className="text-muted-foreground">Cả khu</span>}</TableCell>
                  <TableCell><PriorityBadge priority={w.priority} showNormal /></TableCell>
                  <TableCell><StatusBadge status={status} /></TableCell>
                  <TableCell>
                    <div className="grid w-28 gap-1">
                      <ProgressBar value={open ? done : 1} max={open ? total : 1} label={`Tiến độ ${w.id}`}
                        tone={status === 'Đã hoàn tất' ? 'success' : open ? 'default' : 'muted'} />
                      <span className="text-xs text-muted-foreground">{open ? (total ? `${done}/${total} mục` : '—') : 'Kết thúc'}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{formatDateTime(w.createdAt)}</TableCell>
                  <TableCell><Button variant="link" onClick={() => openWorkOrder(w.id)}>Chi tiết</Button></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}

function AlertsTab({ profile }: { profile: MachineProfile }) {
  const { openAlert } = useWorkspace();
  return (
    <TableCard>
      {profile.alerts.length === 0 ? <EmptyState title="Chưa có cảnh báo" /> : (
        <Table className="min-w-170">
          <TableHeader>
            <TableRow>
              <TableHead>Mã</TableHead>
              <TableHead>Loại</TableHead>
              <TableHead>Rủi ro cao nhất</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead>Mở lúc</TableHead>
              <TableHead><span className="sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {profile.alerts.map(a => (
              <TableRow key={a.id}>
                <TableCell className="font-semibold">{a.id}</TableCell>
                <TableCell>{a.failureType ?? a.kind}</TableCell>
                <TableCell>{a.peakRisk !== null ? `${Math.round(a.peakRisk * 100)}%` : '—'}</TableCell>
                <TableCell>{ALERT_STATUS[a.status] ?? a.status}</TableCell>
                <TableCell className="text-xs">{formatDateTime(a.openedAt)}</TableCell>
                <TableCell><Button variant="link" onClick={() => openAlert(a.id)}>Chi tiết</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}

function PmTab({ profile }: { profile: MachineProfile }) {
  return (
    <TableCard>
      {profile.pmPlans.length === 0 ? <EmptyState title="Chưa có kế hoạch bảo trì định kỳ" /> : (
        <Table className="min-w-150">
          <TableHeader>
            <TableRow>
              <TableHead>Kế hoạch</TableHead>
              <TableHead>Chu kỳ</TableHead>
              <TableHead>Mẫu checklist</TableHead>
              <TableHead>Kỳ tới</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {profile.pmPlans.map(p => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.title}</TableCell>
                <TableCell>Mỗi {p.intervalDays} ngày</TableCell>
                <TableCell>{p.templateCode}</TableCell>
                <TableCell>{formatDate(p.nextDueOn)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}

/** Trang máy (cả màn hình): giám sát trực tiếp + hồ sơ, công việc, cảnh báo, PM. Thay cho hai ngăn trượt cũ. */
export function MachineDetailPage() {
  const { machineCode, machineTab, setMachineTab, machineReturn, closeMachine, machines, role, isAdmin, isLead, openAlertForMachine } = useWorkspace();
  const supervisor = role === 'supervisor';
  const withProfile = supervisor && apiConfigured;
  const admin = useMachineAdmin(machineCode, withProfile);
  const profile = admin.data && admin.data.code === machineCode ? admin.data : null;
  const [editing, setEditing] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [creating, setCreating] = useState(false);

  if (!machineCode) {
    return <EmptyState icon={<Server />} title="Chưa chọn máy" description="Chọn máy trên sơ đồ Tổng quan hoặc trang Máy móc." />;
  }
  const live = machines.find(m => m.id === machineCode);
  const area = live?.area ?? profile?.area ?? '';
  const plan = planOf(area);
  const position = live ?? profile;
  const backendStatus = profile ? backendMachineStatus[profile.status] : undefined;
  const retired = Boolean(profile?.decommissionedOn);
  const tab: MachineTab = withProfile ? machineTab : 'monitor';

  const confirmRetire = async () => { if (await admin.decommission()) setRetiring(false); };

  return (
    <>
      <BackButton label={machineReturn.label} onClick={closeMachine} />
      <PageHeader
        eyebrow={[area, plan?.process, position ? positionLabel(position) : null].filter(Boolean).join(' · ')}
        title={`${machineCode}${profile?.name ? ` · ${profile.name}` : ''}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {live && <StatusBadge status={live.status} />}
            {!live && backendStatus && <ToneBadge tone={backendStatus.tone}>{backendStatus.label}</ToneBadge>}
            {profile && <ToneBadge tone={criticalityTone[profile.criticality]}>{criticalityLabel[profile.criticality]}</ToneBadge>}
            {retired && <ToneBadge tone="neutral">Ngừng sử dụng từ {formatDate(profile?.decommissionedOn ?? null)}</ToneBadge>}
            {profile && (profile.manufacturer || profile.model) && <span className="text-[13px]">{[profile.manufacturer, profile.model].filter(Boolean).join(' · ')}</span>}
          </span>
        }
        actions={<>
          {supervisor && live?.status === 'abnormal' && <Button onClick={() => openAlertForMachine(machineCode)}>Mở cảnh báo <ArrowRight /></Button>}
          {isAdmin && profile && !retired && <Button variant="outline" onClick={() => setEditing(true)}>Sửa hồ sơ</Button>}
          {isAdmin && profile && !retired && (
            <Button variant="destructive-outline" disabled={profile.openAlerts + profile.openWorkOrders > 0} onClick={() => setRetiring(true)}
              title={profile.openAlerts + profile.openWorkOrders > 0 ? 'Còn cảnh báo hoặc công việc đang mở' : undefined}>
              Ngừng sử dụng
            </Button>
          )}
        </>}
      />
      {admin.error && <p role="alert" className="mb-4 text-sm text-danger">{admin.error}</p>}

      <Tabs value={tab} onValueChange={v => setMachineTab(v as MachineTab)} className="gap-5">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="monitor">Giám sát</TabsTrigger>
          {withProfile && <TabsTrigger value="info">Thông tin</TabsTrigger>}
          {withProfile && <TabsTrigger value="work">Công việc{profile ? ` (${profile.openWorkOrders} mở)` : ''}</TabsTrigger>}
          {withProfile && <TabsTrigger value="alerts">Cảnh báo{profile ? ` (${profile.alerts.length})` : ''}</TabsTrigger>}
          {withProfile && <TabsTrigger value="pm">Bảo trì định kỳ{profile ? ` (${profile.pmPlans.length})` : ''}</TabsTrigger>}
        </TabsList>

        <TabsContent value="monitor"><MonitorTab live={live} profile={profile} code={machineCode} /></TabsContent>
        {withProfile && !profile && tab !== 'monitor' && <Skeleton className="h-72 w-full" />}
        {profile && (
          <>
            <TabsContent value="info">
              <Card>
                <CardContent className="grid gap-4">
                  <DescriptionList columns={3} items={[
                    { label: 'Hãng / model', value: [profile.manufacturer, profile.model].filter(Boolean).join(' · ') || '—' },
                    { label: 'Số serial', value: profile.serialNo },
                    { label: 'Vị trí trên mặt bằng', value: `${profile.area} · ${positionLabel(profile)}` },
                    { label: 'Ghi chú vị trí', value: profile.locationNote },
                    { label: 'Đưa vào sử dụng', value: formatDate(profile.commissionedOn) },
                    { label: 'Biến thể sản phẩm (AI4I)', value: profile.machineType },
                    { label: 'Độ quan trọng', value: criticalityLabel[profile.criticality] },
                    { label: 'Đổi trạng thái lúc', value: formatDateTime(profile.statusChangedAt) },
                    { label: 'Đang mở', value: `${profile.openAlerts} cảnh báo · ${profile.openWorkOrders} việc` },
                  ]} />
                  {profile.notes && <p className="rounded-md border bg-background p-3 text-[13px] whitespace-pre-wrap">{profile.notes}</p>}
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="work"><WorkTab profile={profile} onCreate={isLead && !retired ? () => setCreating(true) : undefined} /></TabsContent>
            <TabsContent value="alerts"><AlertsTab profile={profile} /></TabsContent>
            <TabsContent value="pm"><PmTab profile={profile} /></TabsContent>
          </>
        )}
      </Tabs>

      {editing && profile && (
        <MachineFormDialog key={profile.code} open onOpenChange={v => { if (!v) setEditing(false); }} machine={profile} onSave={admin.save} />
      )}
      {isLead && <CreateWorkOrderDialog open={creating} onOpenChange={setCreating} machineCode={machineCode} />}
      <Dialog open={retiring} onOpenChange={setRetiring}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ngừng sử dụng {machineCode}?</DialogTitle>
            <DialogDescription>Máy không còn nhận dữ liệu và không hiện trên sơ đồ. Lịch sử vẫn được giữ.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive-outline" className="w-full" onClick={confirmRetire}>Xác nhận ngừng sử dụng</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
