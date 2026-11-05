import { useWorkspace } from '@/app/workspace';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableCard } from '@/components/common/TableCard';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { HISTORY_FILTERS } from '@/lib/constants';
import { cn } from '@/lib/utils';

const matches = (search: string, ...fields: string[]) => !search || fields.join(' ').toLowerCase().includes(search.toLowerCase());

function SupervisorHistory() {
  const { filteredAlerts, search } = useWorkspace();
  const rows = filteredAlerts.filter(a => a.status !== 'new' && matches(search, a.id, a.machineId));
  return (
    <Table className="min-w-190">
      <TableHeader>
        <TableRow>
          <TableHead>Cảnh báo</TableHead>
          <TableHead>Thiết bị</TableHead>
          <TableHead>Khu</TableHead>
          <TableHead>Phát hiện</TableHead>
          <TableHead>Trạng thái</TableHead>
          <TableHead>Ghi nhận</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(a => (
          <TableRow key={a.id} className={cn(a.status === 'pending' && 'bg-warning-soft/45 hover:bg-warning-soft/60')}>
            <TableCell className="font-semibold">{a.id}</TableCell>
            <TableCell>{a.machineId}</TableCell>
            <TableCell>{a.area}</TableCell>
            <TableCell>{a.detectedAt}</TableCell>
            <TableCell><StatusBadge status={a.status} /></TableCell>
            <TableCell>{a.status === 'closed' ? 'Đã ghi nhận kết quả' : a.assignedArea ? `Đã giao ${a.assignedArea}` : 'Đã cập nhật'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function TechnicianHistory() {
  const { orders, search } = useWorkspace();
  const rows = orders.filter(o => ['Đã hoàn tất', 'Cảnh báo sai'].includes(o.status) && matches(search, o.id, o.machineId));
  return (
    <Table className="min-w-190">
      <TableHeader>
        <TableRow>
          <TableHead>Công việc</TableHead>
          <TableHead>Thiết bị</TableHead>
          <TableHead>Trạng thái</TableHead>
          <TableHead>Kết quả</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(o => (
          <TableRow key={o.id}>
            <TableCell>{o.id}</TableCell>
            <TableCell>{o.machineId}</TableCell>
            <TableCell><StatusBadge status={o.status} /></TableCell>
            <TableCell className="whitespace-normal">{o.result || 'Đã lưu kết quả kiểm tra.'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function HistoryPage() {
  const { role, search, setSearch, alertFilter, setAlertFilter } = useWorkspace();
  const isSupervisor = role === 'supervisor';
  return (
    <>
      <PageHeader
        title={isSupervisor ? 'Lịch sử cảnh báo' : 'Lịch sử xử lý'}
        description={isSupervisor ? 'Tra cứu kết quả và lịch sử xử lý cảnh báo.' : 'Các công việc đã hoàn tất trong khu.'}
        actions={<SearchInput value={search} onValueChange={setSearch} placeholder="Tìm mã máy hoặc mã công việc" />}
      />
      {isSupervisor && (
        <ToggleGroup type="single" variant="chip" spacing={2} value={alertFilter} onValueChange={v => v && setAlertFilter(v)} aria-label="Lọc theo trạng thái" className="mb-4">
          {HISTORY_FILTERS.map(filter => <ToggleGroupItem key={filter} value={filter}>{filter}</ToggleGroupItem>)}
        </ToggleGroup>
      )}
      <TableCard>{isSupervisor ? <SupervisorHistory /> : <TechnicianHistory />}</TableCard>
    </>
  );
}
