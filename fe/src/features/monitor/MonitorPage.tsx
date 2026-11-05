import { Fragment } from 'react';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableCard } from '@/components/common/TableCard';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ALL_AREAS, COMPACT_TABLE_QUERY, DEFAULT_AREA } from '@/lib/constants';
import { formatRisk } from '@/lib/status';

export function MonitorPage() {
  const { machines, filterArea, setFilterArea, openMachine, expandedMonitorId, setExpandedMonitorId } = useWorkspace();
  const visible = machines.filter(m => filterArea === ALL_AREAS || m.area === filterArea);
  return (
    <>
      <PageHeader
        title="Giám sát thiết bị"
        description="Tình trạng các máy trong khu được giao."
        actions={<AreaSelect value={filterArea === ALL_AREAS ? DEFAULT_AREA : filterArea} onChange={setFilterArea} />}
      />
      <TableCard>
        <Table className="min-w-170">
          <TableHeader>
            <TableRow>
              <TableHead>Thiết bị</TableHead>
              <TableHead>Tình trạng</TableHead>
              <TableHead>Dự đoán</TableHead>
              <TableHead>Điểm rủi ro</TableHead>
              <TableHead><span className="sr-only">Thao tác</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map(m => {
              const expanded = expandedMonitorId === m.id;
              return (
                <Fragment key={m.id}>
                  <TableRow
                    aria-expanded={expanded}
                    className="cursor-pointer xl:cursor-default"
                    onClick={() => { if (window.matchMedia(COMPACT_TABLE_QUERY).matches) setExpandedMonitorId(expanded ? null : m.id); }}
                  >
                    <TableCell className="font-semibold">{m.id}</TableCell>
                    <TableCell><StatusBadge status={m.status} /></TableCell>
                    <TableCell>{m.prediction}</TableCell>
                    <TableCell>{formatRisk(m.riskScore)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="link" size="sm" onClick={e => { e.stopPropagation(); openMachine(m.id); }}>Chi tiết</Button>
                    </TableCell>
                  </TableRow>
                  {expanded && (
                    <TableRow className="bg-background hover:bg-background">
                      <TableCell colSpan={5}>
                        <div className="flex flex-wrap items-center gap-6">
                          <div className="grid gap-1"><span className="text-xs text-muted-foreground">Tốc độ quay</span><b className="font-medium">{m.sensor.rotationalSpeed} vòng/phút</b></div>
                          <div className="grid gap-1"><span className="text-xs text-muted-foreground">Mô-men xoắn</span><b className="font-medium">{m.sensor.torque.toFixed(1)} Nm</b></div>
                          <Button variant="outline" size="sm" className="ml-auto" onClick={() => openMachine(m.id)}>Xem thông số đầy đủ</Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
    </>
  );
}
