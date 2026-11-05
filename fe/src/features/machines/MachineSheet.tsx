import { ArrowRight } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { Eyebrow } from '@/components/common/Eyebrow';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { Machine } from '@/domain';
import { formatRisk } from '@/lib/status';
import { cn } from '@/lib/utils';

const sensorRows = (m: Machine) => [
  ['Nhiệt độ khí', `${m.sensor.airTemperature.toFixed(1)} K`],
  ['Nhiệt độ quy trình', `${m.sensor.processTemperature.toFixed(1)} K`],
  ['Tốc độ quay', `${m.sensor.rotationalSpeed} vòng/phút`],
  ['Mô-men xoắn', `${m.sensor.torque.toFixed(1)} Nm`],
  ['Độ mòn dụng cụ', `${m.sensor.toolWear} phút`],
] as const;

/** Ngăn kéo bên phải hiển thị thông tin & cảm biến của một máy. */
export function MachineSheet() {
  const { machine, setMachine, role, openAlertForMachine } = useWorkspace();
  return (
    <Sheet open={machine !== null} onOpenChange={open => { if (!open) setMachine(null); }}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-[540px]">
        {machine && (
          <>
            <SheetHeader className="pb-4">
              <Eyebrow>{machine.area}</Eyebrow>
              <SheetTitle>{machine.id}</SheetTitle>
              <SheetDescription className="sr-only">Thông tin máy {machine.id}</SheetDescription>
            </SheetHeader>
            <div className="grid gap-5 px-4.5 pb-7 sm:px-7">
              <StatusBadge status={machine.status} />
              <div className="grid gap-2 rounded-xl border bg-card p-4.5">
                <span className="text-xs text-muted-foreground">Kết quả dự đoán</span>
                <strong className={cn('text-[19px] font-semibold', machine.prediction === 'Hỏng hóc' && 'text-destructive')}>{machine.prediction}</strong>
                <p className="text-[13px] text-foreground/75">Điểm rủi ro <b className="text-foreground">{formatRisk(machine.riskScore)}</b></p>
                {machine.failureType && <p className="text-[13px] text-foreground/75">Gợi ý loại hỏng: {machine.failureType}</p>}
              </div>
              <section className="grid gap-3">
                <h3 className="text-base font-semibold">Thông số cảm biến</h3>
                <dl className="grid grid-cols-2 gap-2">
                  {sensorRows(machine).map(([label, value]) => (
                    <div key={label} className="grid min-h-17 gap-1.5 rounded-md border p-3">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="text-[13px] font-medium">{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <p className="text-xs text-muted-foreground">Nguồn dự đoán · {machine.modelVersion}</p>
              {machine.status === 'abnormal' && role === 'supervisor' && (
                <Button className="w-full" onClick={() => openAlertForMachine(machine.id)}>Mở cảnh báo <ArrowRight /></Button>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
