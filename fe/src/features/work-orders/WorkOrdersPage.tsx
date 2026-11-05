import { useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { ProgressBar } from '@/components/common/ProgressBar';
import { SearchInput } from '@/components/common/SearchInput';
import { Stat } from '@/components/common/Stat';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { WorkOrder } from '@/domain';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { formatDateTime } from '@/lib/format';
import { ALL_AREAS } from '@/lib/constants';
import { isOverdue, OPEN_WORK_ORDER, originLabel } from '@/lib/status';
import { cn } from '@/lib/utils';

const FILTERS = ['Đang mở', 'Chờ tiếp nhận', 'Đang xử lý', 'Quá hạn', 'Đã kết thúc', 'Tất cả'] as const;
type Filter = (typeof FILTERS)[number];

const matches = (filter: Filter, o: WorkOrder) => {
  switch (filter) {
    case 'Đang mở': return OPEN_WORK_ORDER.includes(o.status);
    case 'Chờ tiếp nhận': return o.status === 'Chờ tiếp nhận';
    case 'Đang xử lý': return o.status === 'Đang xử lý';
    case 'Quá hạn': return isOverdue(o);
    case 'Đã kết thúc': return !OPEN_WORK_ORDER.includes(o.status);
    default: return true;
  }
};

/** Tiến độ = số mục checklist đã xong. Việc đã kết thúc tính là đủ. */
function progressOf(o: WorkOrder) {
  const total = o.checklist.length;
  const done = OPEN_WORK_ORDER.includes(o.status) ? o.checklist.filter(c => c.completed).length : total;
  return { done, total };
}

function WorkProgress({ order }: { order: WorkOrder }) {
  const { done, total } = progressOf(order);
  const finished = !OPEN_WORK_ORDER.includes(order.status);
  const stage = order.status === 'Chờ tiếp nhận' ? 'Chưa bắt đầu' : finished ? 'Kết thúc' : `${done}/${total} mục`;
  return (
    <div className="grid w-32 gap-1">
      <ProgressBar value={finished ? 1 : done} max={finished ? 1 : total} label={`Tiến độ ${order.id}`}
        tone={order.status === 'Đã hoàn tất' ? 'success' : finished ? 'muted' : 'default'} />
      <span className="text-xs text-muted-foreground">{total === 0 && !finished ? 'Không có checklist' : stage}</span>
    </div>
  );
}

/** Việc đang mở lên trước, rồi theo ưu tiên, hạn, thời điểm tạo. */
const byUrgency = (a: WorkOrder, b: WorkOrder) => {
  const open = Number(OPEN_WORK_ORDER.includes(b.status)) - Number(OPEN_WORK_ORDER.includes(a.status));
  if (open) return open;
  const prio = (a.priority ?? 2) - (b.priority ?? 2);
  if (prio) return prio;
  const due = (a.dueAtIso ? Date.parse(a.dueAtIso) : Infinity) - (b.dueAtIso ? Date.parse(b.dueAtIso) : Infinity);
  if (due && Number.isFinite(due)) return due;
  return (b.createdAtIso ?? '').localeCompare(a.createdAtIso ?? '');
};

export function WorkOrdersPage() {
  const { orders, filterArea, setFilterArea, search, setSearch, openWorkOrder, openMachine } = useWorkspace();
  const [filter, setFilter] = useState<Filter>('Đang mở');

  const inArea = useMemo(() => orders.filter(o =>
    (filterArea === ALL_AREAS || o.area === filterArea)
    && (!search || `${o.id} ${o.machineId} ${o.title} ${o.assignee ?? ''}`.toLowerCase().includes(search.toLowerCase()))), [orders, filterArea, search]);
  const rows = inArea.filter(o => matches(filter, o)).sort(byUrgency);

  return (
    <RequiresApi>
      <PageHeader
        title="Công việc"
        description="Theo dõi danh sách và tiến độ. Tạo công việc mới trong tab Công việc của từng máy (trang Máy móc)."
        actions={<>
          <AreaSelect value={filterArea} onChange={setFilterArea} />
          <SearchInput value={search} onValueChange={setSearch} placeholder="Tìm mã, máy, người nhận" />
        </>}
      />

      <div className="mb-4.5 grid grid-cols-2 gap-2 sm:grid-cols-4 md:gap-3.5">
        <Stat layout="boxed" label="Chờ tiếp nhận" value={inArea.filter(o => o.status === 'Chờ tiếp nhận').length} />
        <Stat layout="boxed" label="Đang xử lý" value={inArea.filter(o => o.status === 'Đang xử lý').length} />
        <Stat layout="boxed" label="Quá hạn" value={inArea.filter(isOverdue).length} tone="danger" />
        <Stat layout="boxed" label="Giao đích danh, chờ nhận" value={inArea.filter(o => o.status === 'Chờ tiếp nhận' && o.assigneeId).length} />
      </div>

      <ToggleGroup type="single" variant="chip" spacing={2} value={filter} onValueChange={v => v && setFilter(v as Filter)} aria-label="Lọc theo trạng thái" className="mb-4 flex-wrap">
        {FILTERS.map(f => (
          <ToggleGroupItem key={f} value={f}>
            {f}
            <span className="text-[11px] font-medium tabular-nums text-muted-foreground in-data-[state=on]:text-primary-foreground">{inArea.filter(o => matches(f, o)).length}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <TableCard>
        {rows.length === 0 ? (
          <EmptyState icon={<ClipboardList />} title="Không có công việc phù hợp" description="Đổi bộ lọc. Công việc mới được tạo từ cảnh báo, kế hoạch PM hoặc trang máy." />
        ) : (
          <Table className="min-w-250">
            <TableHeader>
              <TableRow>
                <TableHead>Mã</TableHead>
                <TableHead>Công việc</TableHead>
                <TableHead>Khu</TableHead>
                <TableHead>Người nhận</TableHead>
                <TableHead>Ưu tiên</TableHead>
                <TableHead>Hạn</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead>Tiến độ</TableHead>
                <TableHead><span className="sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(o => (
                <TableRow key={o.id} className={cn(isOverdue(o) && 'bg-danger-soft/40 hover:bg-danger-soft/55')}>
                  <TableCell className="font-semibold">{o.id}</TableCell>
                  <TableCell>
                    <span className="block font-medium">{o.title}</span>
                    <span className="text-xs text-muted-foreground">
                      <Button variant="link" size="xs" onClick={() => openMachine(o.machineId, 'work')}>{o.machineId}</Button> · {o.origin ? originLabel[o.origin] : '—'}
                    </span>
                  </TableCell>
                  <TableCell>{o.area}</TableCell>
                  <TableCell>
                    {o.assignee ?? <span className="text-muted-foreground">Cả khu</span>}
                    {o.status === 'Chờ tiếp nhận' && o.assigneeId && <span className="block text-xs text-muted-foreground">Chờ người này nhận</span>}
                  </TableCell>
                  <TableCell><PriorityBadge priority={o.priority} showNormal /></TableCell>
                  <TableCell>
                    {o.dueAtIso ? formatDateTime(o.dueAtIso) : '—'}
                    {isOverdue(o) && <ToneBadge tone="danger" size="sm" className="ml-1.5">Quá hạn</ToneBadge>}
                  </TableCell>
                  <TableCell><StatusBadge status={o.status} /></TableCell>
                  <TableCell><WorkProgress order={o} /></TableCell>
                  <TableCell><Button variant="link" onClick={() => openWorkOrder(o.id)}>Chi tiết</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>

    </RequiresApi>
  );
}
