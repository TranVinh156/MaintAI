import { useState } from 'react';
import { ArrowRight, Plus, Server } from 'lucide-react';
import { useAdminMachines } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Criticality } from '@/domain';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { ALL_AREAS } from '@/lib/constants';
import { positionLabel } from '@/lib/factory-layout';
import { backendMachineStatus, criticalityLabel, criticalityTone } from '@/lib/status';
import { MachineFormDialog } from './MachineFormDialog';

const CRIT_FILTERS = ['Tất cả', 'A', 'B', 'C'] as const;

/** Danh mục máy. Bấm một máy -> trang máy (cả màn hình), mở sẵn tab Công việc — nơi tạo công việc mới. */
export function MachinesPage() {
  const { isAdmin, openMachine } = useWorkspace();
  const [area, setArea] = useState<string>(ALL_AREAS);
  const [search, setSearch] = useState('');
  const [crit, setCrit] = useState<(typeof CRIT_FILTERS)[number]>('Tất cả');
  const [showRetired, setShowRetired] = useState(false);
  const [adding, setAdding] = useState(false);
  const { machines, error, loading, save } = useAdminMachines(showRetired);
  const open = (code: string) => openMachine(code, 'work');

  const rows = machines.filter(m =>
    (area === ALL_AREAS || m.area === area) && (crit === 'Tất cả' || m.criticality === crit)
    && (!search || `${m.code} ${m.name ?? ''} ${m.serialNo ?? ''} ${m.manufacturer ?? ''}`.toLowerCase().includes(search.toLowerCase())));

  return (
    <RequiresApi>
      <PageHeader
        title="Máy móc"
        description="Chọn một máy để xem giám sát, hồ sơ và tạo công việc cho máy đó."
        actions={<>
          <AreaSelect value={area} onChange={setArea} />
          <SearchInput value={search} onValueChange={setSearch} placeholder="Tìm mã, tên, serial" />
          {isAdmin && <Button onClick={() => setAdding(true)}><Plus />Thêm máy</Button>}
        </>}
      />
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup type="single" variant="chip" spacing={2} value={crit} onValueChange={v => v && setCrit(v as typeof crit)} aria-label="Lọc theo độ quan trọng">
          {CRIT_FILTERS.map(c => <ToggleGroupItem key={c} value={c}>{c === 'Tất cả' ? c : `Hạng ${c}`}</ToggleGroupItem>)}
        </ToggleGroup>
        <ToggleGroup type="single" variant="chip" spacing={2} value={showRetired ? 'all' : 'active'} onValueChange={v => v && setShowRetired(v === 'all')} aria-label="Phạm vi">
          <ToggleGroupItem value="active">Đang dùng</ToggleGroupItem>
          <ToggleGroupItem value="all">Cả máy đã ngừng</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {loading && machines.length === 0 ? <Skeleton className="h-72 w-full" /> : (
        <TableCard>
          {rows.length === 0 ? <EmptyState icon={<Server />} title="Không có máy phù hợp" /> : (
            <Table className="min-w-240">
              <TableHeader>
                <TableRow>
                  <TableHead>Mã</TableHead>
                  <TableHead>Tên / model</TableHead>
                  <TableHead>Khu</TableHead>
                  <TableHead>Vị trí</TableHead>
                  <TableHead>Độ quan trọng</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead>Đang mở</TableHead>
                  <TableHead><span className="sr-only">Thao tác</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(m => {
                  const st = backendMachineStatus[m.status] ?? { label: m.status, tone: 'neutral' as const };
                  return (
                    <TableRow key={m.code}>
                      <TableCell><Button variant="link" className="font-semibold text-foreground" onClick={() => open(m.code)}>{m.code}</Button></TableCell>
                      <TableCell>
                        <span className="block">{m.name ?? '—'}</span>
                        <span className="text-xs text-muted-foreground">{[m.manufacturer, m.model].filter(Boolean).join(' · ')}</span>
                      </TableCell>
                      <TableCell>{m.area}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{positionLabel(m)}</TableCell>
                      <TableCell><ToneBadge tone={criticalityTone[m.criticality as Criticality]} size="sm">{criticalityLabel[m.criticality as Criticality]}</ToneBadge></TableCell>
                      <TableCell>{m.decommissionedOn ? <ToneBadge tone="neutral" size="sm">Ngừng sử dụng</ToneBadge> : <ToneBadge tone={st.tone} size="sm">{st.label}</ToneBadge>}</TableCell>
                      <TableCell className="text-xs">{m.openAlerts} cảnh báo · {m.openWorkOrders} việc</TableCell>
                      <TableCell><Button variant="outline" size="sm" onClick={() => open(m.code)}>Công việc <ArrowRight /></Button></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </TableCard>
      )}

      {adding && <MachineFormDialog open onOpenChange={setAdding} machine={null} onSave={save} />}
    </RequiresApi>
  );
}
