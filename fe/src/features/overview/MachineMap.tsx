import { ArrowLeft, ArrowLeftRight, ArrowRight, DoorOpen, Maximize2 } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { MachineStatusDot } from '@/components/common/MachineStatusDot';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { Machine, MachineStatus } from '@/domain';
import { ALL_AREAS } from '@/lib/constants';
import {
  FACTORY_PLAN, LAYOUT_NOTE, MATERIAL_FLOW, SUPPORT_ZONES, buildAreaGrid, machineSeq, planOf, positionLabel,
  type AreaGrid, type AreaPlan, type SupportZone,
} from '@/lib/factory-layout';
import { formatRisk, machineStatusLabel } from '@/lib/status';
import { cn } from '@/lib/utils';

const LEGEND: MachineStatus[] = ['active', 'abnormal', 'off-hours', 'degraded', 'no-data'];
const NORTH = FACTORY_PLAN.filter(p => p.side === 'north');
const SOUTH = FACTORY_PLAN.filter(p => p.side === 'south');

/**
 * Mặt bằng co giãn theo khung: bề ngang mỗi khối tỉ lệ với số "đơn vị" (1 đơn vị ≈ 1 ô máy), nên hai phía lối xe nâng
 * cùng tỉ lệ dù số máy khác nhau; phần thiếu bù bằng ô "Dự phòng mở rộng". Class phải là chuỗi literal để Tailwind sinh ra.
 */
const GROW = ['grow-0', 'grow', 'grow-2', 'grow-3', 'grow-4', 'grow-5', 'grow-6', 'grow-7', 'grow-8', 'grow-9', 'grow-10',
  'grow-11', 'grow-12', 'grow-13', 'grow-14', 'grow-15', 'grow-16', 'grow-17', 'grow-18', 'grow-19', 'grow-20'];
const grow = (units: number) => GROW[Math.min(Math.max(Math.round(units), 0), GROW.length - 1)];
const ZONE_UNITS = 2;
/** Cột nhãn dãy + viền khu chiếm thêm khoảng 1 ô. */
const areaUnits = (slots: number) => slots + 1;

interface TileProps {
  machine: Machine;
  /** Máy không khớp ô tìm kiếm: vẫn giữ chỗ trên mặt bằng nhưng làm mờ. */
  dimmed: boolean;
  onSelect: (m: Machine) => void;
}

/**
 * Ô máy tự lấp đầy chỗ của nó. Container query quyết định lượng thông tin:
 * hẹp -> chấm + 4 số cuối; ≥ 92px -> mã đầy đủ; ≥ 112px -> thêm trạng thái và rủi ro.
 */
function MachineTile({ machine: m, dimmed, onSelect }: TileProps) {
  return (
    <button
      type="button"
      onClick={() => onSelect(m)}
      aria-label={`${m.id}, ${m.area}, ${positionLabel(m)}, ${machineStatusLabel[m.status]}`}
      title={`${m.id} · ${positionLabel(m)} · ${machineStatusLabel[m.status]}`}
      className={cn(
        '@container flex min-h-7 min-w-0 flex-1 basis-0 overflow-hidden rounded-md border bg-background transition-colors outline-none hover:border-foreground/35 hover:bg-card focus-visible:ring-[3px] focus-visible:ring-ring',
        m.status === 'abnormal' && 'border-danger-border bg-danger-soft/40',
        dimmed && 'opacity-30',
      )}
    >
      <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 @min-[112px]:items-start @min-[112px]:px-2.5">
        <span className="flex items-center gap-1.5">
          <MachineStatusDot status={m.status} className="size-2.25" />
          <b className="hidden text-xs font-semibold tracking-[-.2px] @min-[92px]:inline @min-[112px]:text-[13px]">{m.id}</b>
        </span>
        <span className="text-[11px] font-medium tracking-[-.3px] @min-[60px]:text-[13px] @min-[92px]:hidden">{machineSeq(m.id)}</span>
        <span className="hidden text-[11px] text-muted-foreground @min-[112px]:inline">{machineStatusLabel[m.status]}</span>
        {m.riskScore !== null && (
          <span className={cn('hidden text-[11px] @min-[112px]:inline', m.status === 'abnormal' ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
            Rủi ro {formatRisk(m.riskScore)}
          </span>
        )}
      </span>
    </button>
  );
}

/** Ô trống trên lưới (chưa đặt máy) — giữ đúng hình dạng dãy. */
function EmptySlot() {
  return <span aria-hidden className="min-h-7 min-w-0 flex-1 basis-0 rounded-md border border-dashed border-border/80" />;
}

/** Lối đi bộ giữa hai dãy máy quay mặt vào nhau. */
function InnerAisle({ label }: { label?: string }) {
  return (
    <div className="flex flex-none items-center gap-2 text-[10px] text-muted-foreground" aria-hidden>
      <span className="h-px flex-1 border-t border-dashed" />
      {label && <span className="whitespace-nowrap">{label}</span>}
      <span className="h-px flex-1 border-t border-dashed" />
    </div>
  );
}


/** Lối xe nâng chạy suốt xưởng; dock nhập/xuất chung ở đầu hồi bên trái (luồng chữ U). */
function MainAisle() {
  return (
    <div className="grid gap-0.5 rounded-md border border-dashed bg-muted/50 px-3 py-1.5 text-[11px] text-muted-foreground">
      <div className="flex items-center gap-2">
        <span className="inline-flex flex-none items-center gap-1 font-semibold text-foreground">
          <ArrowLeftRight className="size-3.5" aria-hidden />Dock nhập / xuất
        </span>
        <span className="h-px flex-1 border-t-2 border-dashed border-border" aria-hidden />
        <span className="inline-flex items-center gap-1 whitespace-nowrap">phôi vào <ArrowRight className="size-3" aria-hidden /></span>
        <span className="h-px flex-1 border-t-2 border-dashed border-border" aria-hidden />
        <span className="whitespace-nowrap">Lối xe nâng · ~2,5 m</span>
        <span className="h-px flex-1 border-t-2 border-dashed border-border" aria-hidden />
        <span className="inline-flex items-center gap-1 whitespace-nowrap"><ArrowLeft className="size-3" aria-hidden /> thành phẩm ra</span>
        <span className="h-px flex-1 border-t-2 border-dashed border-border" aria-hidden />
      </div>
      <p className="text-center text-[10px]">Luồng chữ U: {MATERIAL_FLOW.join(' → ')} · {LAYOUT_NOTE}</p>
    </div>
  );
}

/** Khu phụ trợ ở hai đầu hồi (không có máy giám sát). */
function SupportBlock({ zone }: { zone: SupportZone }) {
  return (
    <div className={cn('flex min-w-0 basis-0 flex-col justify-center gap-1 rounded-lg border border-dashed bg-muted/40 p-2 text-center', grow(ZONE_UNITS))}>
      <span className="text-xs font-semibold">{zone.label}</span>
      <span className="text-[10px] leading-snug text-muted-foreground">{zone.detail}</span>
    </div>
  );
}

function ReserveBlock({ units }: { units: number }) {
  return (
    <div aria-hidden className={cn('flex min-w-0 basis-0 items-center justify-center rounded-lg border border-dashed p-2 text-center text-[10px] text-muted-foreground', grow(units))}>
      Dự phòng mở rộng
    </div>
  );
}

interface BlockProps {
  grid: AreaGrid;
  highlight: Set<string>;
  onSelect: (m: Machine) => void;
  onOpenArea: (area: string) => void;
}

/** Một khu trên mặt bằng tổng. Cửa khu quay ra lối xe nâng; dãy 1 sát cửa. */
function AreaBlock({ grid, highlight, onSelect, onOpenArea }: BlockProps) {
  const { plan } = grid;
  const north = plan.side === 'north';
  return (
    <section
      aria-label={`${plan.name}, ${plan.process}, ${grid.machineCount} máy`}
      className={cn('flex min-w-0 basis-0 flex-col gap-1.5 rounded-lg border bg-card p-2', grow(areaUnits(grid.slots)))}
    >
      {/* Hàng tên khu nằm ở cạnh giáp lối xe nâng, cũng là chỗ đặt cửa khu. */}
      <div className={cn('flex flex-none items-center justify-between gap-2', north && 'order-last')}>
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm leading-tight font-semibold">
          <DoorOpen className="size-3.5 flex-none text-muted-foreground" aria-label="Cửa khu" />
          <span className="truncate">{plan.name} <span className="text-[11px] font-normal text-muted-foreground">· {plan.process}</span></span>
        </h3>
        <Button variant="link" size="xs" onClick={() => onOpenArea(plan.name)} aria-label={`Xem mặt bằng ${plan.name}`}>
          {grid.machineCount} máy <Maximize2 />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1">
        {grid.rows.map((row, i) => (
          <div key={row.bay} className="contents">
            {i > 0 && <InnerAisle />}
            <div className="flex min-h-0 flex-1 items-stretch gap-1">
              <span className="grid w-5 flex-none place-items-center text-[10px] text-muted-foreground" title={`Dãy ${row.bay}`}>D{row.bay}</span>
              {row.cells.map((m, slot) => m
                ? <MachineTile key={m.id} machine={m} dimmed={!highlight.has(m.id)} onSelect={onSelect} />
                : <EmptySlot key={`empty-${slot}`} />)}
            </div>
          </div>
        ))}
      </div>
      {grid.unplaced.length > 0 && <p className="flex-none text-[11px] text-muted-foreground">+{grid.unplaced.length} máy chưa xếp vị trí</p>}
    </section>
  );
}

/** Mặt bằng toàn xưởng: phía bắc, lối xe nâng, phía nam — lấp đầy khung chứa. */
function PlantPlan({ machines, highlight, onSelect, onOpenArea }: Omit<BlockProps, 'grid'> & { machines: Machine[] }) {
  const sides = (['north', 'south'] as const).map(side => {
    const plans = side === 'north' ? NORTH : SOUTH;
    const grids = plans.map(p => buildAreaGrid(p, machines));
    const zones = SUPPORT_ZONES.filter(z => z.side === side);
    const units = grids.reduce((n, g) => n + areaUnits(g.slots), 0) + zones.length * ZONE_UNITS;
    return { side, grids, zones, units };
  });
  const maxUnits = Math.max(...sides.map(s => s.units));
  const row = ({ side, grids, zones, units }: (typeof sides)[number]) => (
    <div className="flex min-h-0 items-stretch gap-2">
      {zones.filter(z => z.end === 'west').map(z => <SupportBlock key={z.label} zone={z} />)}
      {grids.map(g => <AreaBlock key={g.plan.code} grid={g} highlight={highlight} onSelect={onSelect} onOpenArea={onOpenArea} />)}
      {units < maxUnits && <ReserveBlock key={`${side}-reserve`} units={maxUnits - units} />}
      {zones.filter(z => z.end === 'east').map(z => <SupportBlock key={z.label} zone={z} />)}
    </div>
  );
  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 rounded-lg border-2 bg-background p-2 sm:p-2.5">
      {row(sides[0])}
      <MainAisle />
      {row(sides[1])}
    </div>
  );
}

/** Sơ đồ nhỏ vị trí khu đang xem trong toàn xưởng; bấm để chuyển khu. */
function AreaLocator({ current, onOpenArea }: { current: string; onOpenArea: (area: string) => void }) {
  const cell = (p: AreaPlan) => (
    <button
      key={p.code}
      type="button"
      onClick={() => onOpenArea(p.name)}
      aria-current={p.name === current ? 'true' : undefined}
      aria-label={`Chuyển sang ${p.name}`}
      className={cn(
        'h-6 min-w-0 flex-1 rounded-sm border text-[11px] font-medium transition-colors outline-none hover:border-foreground/35 focus-visible:ring-[3px] focus-visible:ring-ring',
        p.name === current ? 'border-foreground bg-primary text-primary-foreground' : 'bg-background text-muted-foreground',
      )}
    >
      {p.code}
    </button>
  );
  return (
    <nav aria-label="Vị trí khu trong xưởng" className="grid w-28 flex-none gap-1 rounded-md border bg-background p-1.5">
      <div className="flex gap-1">{NORTH.map(cell)}</div>
      <div className="h-1 rounded-full border border-dashed bg-muted/50" aria-hidden />
      <div className="flex gap-1">{SOUTH.map(cell)}</div>
    </nav>
  );
}

/** Mặt bằng chi tiết một khu, lấp đầy khung: thước vị trí, dãy máy, lối đi bộ, cửa ra lối xe nâng. */
function AreaFloor({ grid, highlight, onSelect }: Omit<BlockProps, 'onOpenArea'>) {
  const { plan } = grid;
  const north = plan.side === 'north';
  const columns = Array.from({ length: grid.slots }, (_, i) => i + 1);
  const toMainAisle = (
    <div className="flex flex-none items-center gap-2 rounded-md border border-dashed bg-muted/50 px-3 py-1.5 text-[11px] text-muted-foreground">
      <DoorOpen className="size-3.5 flex-none" aria-hidden />
      <span>Cửa khu · ra lối xe nâng</span>
      <span className="h-px flex-1 border-t-2 border-dashed border-border" aria-hidden />
      <span className="inline-flex items-center gap-1 whitespace-nowrap"><ArrowLeft className="size-3.5" aria-hidden />Dock nhập / xuất</span>
    </div>
  );
  const backWall = <div className="flex-none border-t-4 border-double border-border pt-0.5 text-center text-[10px] text-muted-foreground">Tường hậu</div>;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 rounded-lg border-2 bg-background p-2.5 sm:p-3">
      {north ? backWall : toMainAisle}
      <div className="flex flex-none gap-2 pl-14 text-center text-[10px] text-muted-foreground" aria-hidden>
        {columns.map(c => <span key={c} className="min-w-0 flex-1 basis-0">Vị trí {c}</span>)}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {grid.rows.map((row, i) => (
          <div key={row.bay} className="contents">
            {i > 0 && <InnerAisle label="Lối đi bộ · ~1,2 m · hai dãy quay mặt vào nhau" />}
            <div className="flex min-h-0 flex-1 items-stretch gap-2">
              <span className="grid w-12 flex-none content-center text-xs font-semibold">
                Dãy {row.bay}
                {row.bay === 1 && <span className="text-[10px] font-normal text-muted-foreground">sát lối xe nâng</span>}
              </span>
              {row.cells.map((m, slot) => m
                ? <MachineTile key={m.id} machine={m} dimmed={!highlight.has(m.id)} onSelect={onSelect} />
                : <EmptySlot key={`empty-${slot}`} />)}
            </div>
          </div>
        ))}
      </div>
      {grid.unplaced.length > 0 && (
        <div className="flex flex-none flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          Chưa xếp vị trí:
          {grid.unplaced.map(m => (
            <Button key={m.id} variant="outline" size="xs" onClick={() => onSelect(m)}>{m.id}</Button>
          ))}
        </div>
      )}
      {north ? toMainAisle : backWall}
    </div>
  );
}

/**
 * Sơ đồ thiết bị theo mặt bằng xưởng (fe/src/lib/factory-layout.ts). Lấp đầy chiều cao khung cha:
 * từ lg trở lên trang Tổng quan đặt nó vào khung cao cố định để cả trang nằm gọn trong một màn hình.
 */
export function MachineMap({ className }: { className?: string }) {
  const { machines, filteredMachines, filterArea, setFilterArea, openMachine } = useWorkspace();
  const select = (m: Machine) => openMachine(m.id, 'monitor');
  const highlight = new Set(filteredMachines.map(m => m.id));
  const plan = filterArea === ALL_AREAS ? undefined : planOf(filterArea);
  const grid = plan ? buildAreaGrid(plan, machines) : null;

  return (
    <Card className={cn('min-h-0 min-w-0 gap-3 py-3.5 sm:gap-3 sm:py-4', className)}>
      <CardHeader className="flex flex-none flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <CardTitle>
            {plan ? `Mặt bằng ${plan.name} · ${plan.process}` : 'Sơ đồ thiết bị'}
            {grid && <span className="ml-2 text-xs font-normal text-muted-foreground">{grid.rows.length} dãy × {grid.slots} vị trí</span>}
          </CardTitle>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {LEGEND.map(status => (
              <li key={status} className="inline-flex items-center gap-1.5"><MachineStatusDot status={status} />{machineStatusLabel[status]}</li>
            ))}
          </ul>
          {plan && (
            <>
              <AreaLocator current={plan.name} onOpenArea={setFilterArea} />
              <Button variant="outline" size="sm" onClick={() => setFilterArea(ALL_AREAS)}><ArrowLeft />Toàn xưởng</Button>
            </>
          )}
        </div>
      </CardHeader>
      {/* Màn hẹp: giữ tỉ lệ mặt bằng bằng bề ngang tối thiểu + cuộn ngang thay vì bóp nhỏ ô máy. */}
      <CardContent className="min-h-0 flex-1 overflow-x-auto">
        <div className="h-full max-lg:min-h-90 max-lg:min-w-180">
          {grid
            ? <AreaFloor grid={grid} highlight={highlight} onSelect={select} />
            : <PlantPlan machines={machines} highlight={highlight} onSelect={select} onOpenArea={setFilterArea} />}
        </div>
      </CardContent>
    </Card>
  );
}
