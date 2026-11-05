import { useState } from 'react';
import { Plus, Server } from 'lucide-react';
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { AdminMachine, Criticality } from '@/domain';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { ALL_AREAS } from '@/lib/constants';
import { backendMachineStatus, criticalityLabel, criticalityTone } from '@/lib/status';
import { MachineFormDialog } from './MachineFormDialog';
import { MachineProfileSheet } from './MachineProfileSheet';

const CRIT_FILTERS = ['Tất cả', 'A', 'B', 'C'] as const;

export function MachinesPage() {
  const { isAdmin } = useWorkspace();
  const [area, setArea] = useState<string>(ALL_AREAS);
  const [search, setSearch] = useState('');
  const [crit, setCrit] = useState<(typeof CRIT_FILTERS)[number]>('Tất cả');
  const [showRetired, setShowRetired] = useState(false);
  const [profile, setProfile] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminMachine | 'new' | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const { machines, error, loading, save, decommission } = useAdminMachines(showRetired);

  const confirmRetire = async () => {
    if (!retiring || !(await decommission(retiring))) return;
    setRetiring(null);
    setProfile(null);
  };

  const rows = machines.filter(m =>
    (area === ALL_AREAS || m.area === area) && (crit === 'Tất cả' || m.criticality === crit)
    && (!search || `${m.code} ${m.name ?? ''} ${m.serialNo ?? ''} ${m.manufacturer ?? ''}`.toLowerCase().includes(search.toLowerCase())));

  return (
    <RequiresApi>
      <PageHeader
        title="Máy móc"
        description="Hồ sơ thiết bị, độ quan trọng và lịch sử bảo trì."
        actions={<>
          <AreaSelect value={area} onChange={setArea} />
          <SearchInput value={search} onValueChange={setSearch} placeholder="Tìm mã, tên, serial" />
          {isAdmin && <Button onClick={() => setEditing('new')}><Plus />Thêm máy</Button>}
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
            <Table className="min-w-220">
              <TableHeader>
                <TableRow>
                  <TableHead>Mã</TableHead>
                  <TableHead>Tên / model</TableHead>
                  <TableHead>Khu</TableHead>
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
                      <TableCell className="font-semibold">{m.code}</TableCell>
                      <TableCell>
                        <span className="block">{m.name ?? '—'}</span>
                        <span className="text-xs text-muted-foreground">{[m.manufacturer, m.model].filter(Boolean).join(' · ')}</span>
                      </TableCell>
                      <TableCell>{m.area}</TableCell>
                      <TableCell><ToneBadge tone={criticalityTone[m.criticality as Criticality]} size="sm">{criticalityLabel[m.criticality as Criticality]}</ToneBadge></TableCell>
                      <TableCell>{m.decommissionedOn ? <ToneBadge tone="neutral" size="sm">Ngừng sử dụng</ToneBadge> : <ToneBadge tone={st.tone} size="sm">{st.label}</ToneBadge>}</TableCell>
                      <TableCell className="text-xs">{m.openAlerts} cảnh báo · {m.openWorkOrders} việc</TableCell>
                      <TableCell><Button variant="link" onClick={() => setProfile(m.code)}>Hồ sơ</Button></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </TableCard>
      )}

      <MachineProfileSheet
        code={profile}
        onClose={() => setProfile(null)}
        onEdit={() => setEditing(machines.find(m => m.code === profile) ?? null)}
        onDecommission={() => setRetiring(profile)}
      />
      {editing && (
        <MachineFormDialog key={editing === 'new' ? 'new' : editing.code} open onOpenChange={v => { if (!v) setEditing(null); }}
          machine={editing === 'new' ? null : editing} onSave={save} />
      )}
      <Dialog open={retiring !== null} onOpenChange={v => { if (!v) setRetiring(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ngừng sử dụng {retiring}?</DialogTitle>
            <DialogDescription>Máy không còn nhận dữ liệu và không hiện trên sơ đồ. Lịch sử vẫn được giữ.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive-outline" className="w-full" onClick={confirmRetire}>
              Xác nhận ngừng sử dụng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </RequiresApi>
  );
}
