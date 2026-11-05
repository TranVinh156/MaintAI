import { ChevronRight, ClipboardCheck } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { Stat } from '@/components/common/Stat';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ToneBadge } from '@/components/common/ToneBadge';
import type { WorkOrder } from '@/domain';
import { formatDateTime } from '@/lib/format';
import { isOverdue, OPEN_WORK_ORDER } from '@/lib/status';

const SUMMARY: WorkOrder['status'][] = ['Chờ tiếp nhận', 'Đang xử lý', 'Đã hoàn tất'];

/** Việc đang mở lên trước, rồi ưu tiên cao, rồi hạn gần. */
const byUrgency = (a: WorkOrder, b: WorkOrder) =>
  Number(OPEN_WORK_ORDER.includes(b.status)) - Number(OPEN_WORK_ORDER.includes(a.status))
  || (a.priority ?? 2) - (b.priority ?? 2)
  || (a.dueAtIso ?? '9').localeCompare(b.dueAtIso ?? '9');

export function TaskListPage() {
  const { orders, openTask, userId, userArea } = useWorkspace();
  const mine = (o: WorkOrder) => userId !== null && o.assigneeId === userId;
  const visible = orders
    .filter(o => mine(o) || (o.area === userArea && !o.assigneeId))
    .sort(byUrgency);

  return (
    <>
      <PageHeader
        title="Danh sách việc"
        description="Công việc trong khu phụ trách và việc được giao trực tiếp cho bạn."
      />
      <div className="mb-4.5 grid grid-cols-3 gap-2 md:gap-3.5">
        {SUMMARY.map(status => (
          <Stat key={status} layout="boxed" label={status} value={visible.filter(o => o.status === status).length} />
        ))}
      </div>
      {visible.length === 0 && <EmptyState icon={<ClipboardCheck />} title="Không có công việc" description="Chưa có việc trong khu phụ trách hoặc giao trực tiếp cho bạn." />}
      <ul className="grid gap-2.5">
        {visible.map(o => {
          return (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => openTask(o)}
                className="flex w-full items-center gap-2.5 rounded-md border bg-card p-3.5 text-left transition-colors outline-none hover:border-foreground/30 focus-visible:ring-[3px] focus-visible:ring-ring sm:gap-4 sm:px-5 sm:py-4.5"
              >
                <span className="grid size-10.5 flex-none place-items-center rounded-sm border bg-background"><ClipboardCheck className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{o.id} · {o.area}</span>
                    <PriorityBadge priority={o.priority} size="sm" />
                    {isOverdue(o) && <ToneBadge tone="danger" size="sm">Quá hạn</ToneBadge>}
                    {o.status === 'Chờ tiếp nhận' && mine(o) && <ToneBadge tone="info" size="sm">Giao cho bạn</ToneBadge>}
                    <StatusBadge status={o.status} className="ml-auto" />
                  </span>
                  <span className="mt-2 mb-1 block text-sm font-semibold sm:text-base">{o.title}</span>
                  <span className="block text-[13px] text-muted-foreground">
                    {o.checklist.length} mục kiểm tra · Giao lúc {o.createdAt}{o.dueAtIso ? ` · Hạn ${formatDateTime(o.dueAtIso)}` : ''}
                  </span>
                </span>
                <ChevronRight className="size-5 flex-none" />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
