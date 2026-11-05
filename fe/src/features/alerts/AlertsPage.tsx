import { ChevronRight, ShieldAlert } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableCard } from '@/components/common/TableCard';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Alert } from '@/domain';
import { ALERT_FILTERS } from '@/lib/constants';
import { alertPredictionLabel, formatRisk, isDisconnected } from '@/lib/status';
import { cn } from '@/lib/utils';

const matchesFilter = (filter: string, alert: Alert) =>
  filter === 'Tất cả' ? true
    : filter === 'Đang chờ tiếp nhận' ? ['pending', 'escalated'].includes(alert.status)
      : filter === 'Đã đóng' ? alert.status === 'closed'
        : alert.status === 'false-alarm';

export function AlertsPage() {
  const { alerts, filteredAlerts, search, setSearch, filterArea, setFilterArea, alertFilter, setAlertFilter, openAlert } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Cảnh báo"
        description="Theo dõi và xử lý sự cố theo thời gian."
        actions={<>
          <SearchInput value={search} onValueChange={setSearch} placeholder="Tìm mã máy hoặc cảnh báo" />
          <AreaSelect value={filterArea} onChange={setFilterArea} />
        </>}
      />

      <ToggleGroup type="single" variant="chip" spacing={2} value={alertFilter} onValueChange={v => v && setAlertFilter(v)} aria-label="Lọc theo trạng thái" className="mb-4">
        {ALERT_FILTERS.map(filter => (
          <ToggleGroupItem key={filter} value={filter}>
            {filter}
            <span className="text-[11px] font-medium tabular-nums text-muted-foreground in-data-[state=on]:text-primary-foreground">{alerts.filter(a => matchesFilter(filter, a)).length}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <TableCard>
        <Table className="min-w-190">
          <TableHeader>
            <TableRow>
              <TableHead>Cảnh báo</TableHead>
              <TableHead>Thiết bị</TableHead>
              <TableHead>Khu</TableHead>
              <TableHead>Dự đoán</TableHead>
              <TableHead>Điểm rủi ro</TableHead>
              <TableHead>Phát hiện</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead><span className="sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredAlerts.map(a => (
              <TableRow key={a.id} className={cn(a.status === 'pending' && 'bg-warning-soft/45 hover:bg-warning-soft/60')}>
                <TableCell className="font-semibold">{a.id}</TableCell>
                <TableCell>{a.machineId}</TableCell>
                <TableCell>{a.area}</TableCell>
                <TableCell className={cn(isDisconnected(a) && 'text-destructive')}>{alertPredictionLabel(a)}</TableCell>
                <TableCell>{formatRisk(a.riskScore)}</TableCell>
                <TableCell>{a.detectedAt}</TableCell>
                <TableCell><StatusBadge status={a.status} /></TableCell>
                <TableCell className="text-right">
                  <Button variant="link" size="sm" onClick={() => openAlert(a.id)}>Xem chi tiết <ChevronRight /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {filteredAlerts.length === 0 && (
          <EmptyState className="border-t" icon={<ShieldAlert />} title="Không có cảnh báo phù hợp" description="Thử đổi bộ lọc hoặc từ khóa tìm kiếm." />
        )}
      </TableCard>
    </>
  );
}
