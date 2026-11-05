import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useShiftReport } from '@/app/management';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { Field } from '@/components/common/Field';
import { PageHeader } from '@/components/common/PageHeader';
import { Stat } from '@/components/common/Stat';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { ALL_AREAS, areaCodeOf } from '@/lib/constants';
import { addDays, formatDayShort, formatMinutes, today } from '@/lib/format';

/** MTTA = tạo → tiếp nhận; MTTR = tiếp nhận → kết thúc. Tính từ dữ liệu gốc ở backend, không lưu sẵn. */
export function ShiftReportPage() {
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [area, setArea] = useState<string>(ALL_AREAS);
  const { data, error, loading } = useShiftReport(from, to, area === ALL_AREAS ? undefined : areaCodeOf(area));
  const t = data?.totals;

  return (
    <RequiresApi>
      <PageHeader
        title="Báo cáo theo ca"
        description="Thời gian phản hồi (MTTA), thời gian xử lý (MTTR) và khối lượng việc của từng ca."
        actions={<>
          <Field label="Từ ngày" htmlFor="report-from" className="gap-1"><Input id="report-from" type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label="Đến ngày" htmlFor="report-to" className="gap-1"><Input id="report-to" type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></Field>
          <AreaSelect value={area} onChange={setArea} />
        </>}
      />
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="mb-4.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 md:gap-3.5">
        <Stat layout="boxed" label="Cảnh báo mới" value={t?.alertsOpened ?? '—'} />
        <Stat layout="boxed" label="Việc tạo mới" value={t?.workOrdersCreated ?? '—'} />
        <Stat layout="boxed" label="Việc kết thúc" value={t?.workOrdersClosed ?? '—'} tone="success" />
        <Stat layout="boxed" label="Đang quá hạn" value={t?.overdueOpen ?? '—'} tone="danger" />
        <Stat layout="boxed" label="MTTA" value={formatMinutes(t?.mttaMinutes)} />
        <Stat layout="boxed" label="MTTR" value={formatMinutes(t?.mttrMinutes)} />
      </div>
      {loading && !data ? <Skeleton className="h-72 w-full" /> : (
        <TableCard>
          {!data || data.shifts.length === 0 ? <EmptyState icon={<BarChart3 />} title="Không có ca nào trong khoảng này" /> : (
            <Table className="min-w-245">
              <TableHeader>
                <TableRow>
                  <TableHead>Ca</TableHead>
                  <TableHead>Khu</TableHead>
                  <TableHead>Trưởng ca</TableHead>
                  <TableHead>KTV</TableHead>
                  <TableHead>Cảnh báo</TableHead>
                  <TableHead>Việc tạo / xong</TableHead>
                  <TableHead>MTTA</TableHead>
                  <TableHead>MTTR</TableHead>
                  <TableHead>Giờ công</TableHead>
                  <TableHead>Bàn giao</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.shifts.map(s => (
                  <TableRow key={s.shiftId}>
                    <TableCell><b>{s.shiftName}</b> · {formatDayShort(s.date)}</TableCell>
                    <TableCell>{s.area}</TableCell>
                    <TableCell>{s.lead ?? <span className="text-warning">Không có</span>}</TableCell>
                    <TableCell>{s.technicians}</TableCell>
                    <TableCell>{s.alertsOpened}</TableCell>
                    <TableCell>{s.workOrdersCreated} / {s.workOrdersClosed}</TableCell>
                    <TableCell>{formatMinutes(s.mttaMinutes)}</TableCell>
                    <TableCell>{formatMinutes(s.mttrMinutes)}</TableCell>
                    <TableCell>{formatMinutes(s.laborMinutes)}</TableCell>
                    <TableCell>{s.handedOver ? <ToneBadge tone="success" size="sm">Đã bàn giao</ToneBadge> : <ToneBadge tone="neutral" size="sm">Chưa</ToneBadge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TableCard>
      )}
    </RequiresApi>
  );
}
