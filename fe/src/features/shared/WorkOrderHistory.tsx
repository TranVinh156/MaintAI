import { History } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { WorkOrderEvent } from '@/domain';
import { formatDateTime } from '@/lib/format';

const describe = (e: WorkOrderEvent) => {
  if (e.type === 'CREATED') return `Tạo và giao cho ${e.assignee ?? e.area}`;
  if (e.type === 'ASSIGNED') return `Giao lại cho ${e.assignee ?? e.area}`;
  if (e.to === 'PENDING_ACCEPT') return `Giao lại cho ${e.assignee ?? e.area} · ${e.fromLabel} → ${e.toLabel}`;
  return `${e.fromLabel} → ${e.toLabel}`;
};

/** Lịch sử lệnh công việc (work_order_events, do trigger DB ghi nên không thể thiếu bước nào). */
export function WorkOrderHistory({ events }: { events: WorkOrderEvent[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Lịch sử</CardTitle>
        <CardDescription>Mỗi lần tạo, giao, tiếp nhận và kết thúc đều được ghi lại.</CardDescription>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <EmptyState icon={<History />} title="Chưa có sự kiện" />
        ) : (
          <ol className="grid gap-3 border-l pl-4">
            {events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="grid gap-0.5 text-[13px]">
                <span className="font-semibold">{describe(e)}</span>
                <span className="text-xs text-muted-foreground">{formatDateTime(e.at)} · {e.actor}</span>
                {e.note && <span className="text-xs text-foreground/75">{e.note}</span>}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
