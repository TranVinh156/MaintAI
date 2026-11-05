import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Copy, Plus, UserMinus } from 'lucide-react';
import { useShiftDefinitions, useShiftWeek, useStaff } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Shift, ShiftDefinition } from '@/domain';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { areaCodeOf, AREAS, DEFAULT_AREA } from '@/lib/constants';
import { addDays, formatDate, formatDayShort, today, weekStart } from '@/lib/format';
import { absenceReasonLabel, shiftStatusLabel } from '@/lib/status';
import { AbsenceDialog } from './AbsenceDialog';
import { ShiftEditDialog } from './ShiftEditDialog';

interface Editing { date: string; definition: ShiftDefinition; shift: Shift | undefined }

function ShiftCell({ shift, editable, onEdit }: { shift: Shift | undefined; editable: boolean; onEdit: () => void }) {
  if (!shift) {
    return editable
      ? <Button variant="link" size="sm" onClick={onEdit}><Plus className="size-3.5" />Xếp ca</Button>
      : <span className="text-xs text-muted-foreground">—</span>;
  }
  const lead = shift.members.find(m => m.role === 'LEAD');
  const techs = shift.members.filter(m => m.role === 'TECH');
  return (
    <div className="grid gap-1 text-xs">
      <span className="flex flex-wrap gap-1">
        {shift.status !== 'PLANNED' && <ToneBadge tone={shiftStatusLabel[shift.status].tone} size="sm">{shiftStatusLabel[shift.status].label}</ToneBadge>}
        {shift.handedOver && <ToneBadge tone="info" size="sm">Đã bàn giao</ToneBadge>}
      </span>
      <b className={lead ? undefined : 'font-normal text-warning'}>{lead ? lead.name : 'Chưa có trưởng ca'}</b>
      {techs.map(t => <span key={t.userId} className={t.absent ? 'text-warning line-through' : 'text-foreground/80'}>{t.name}</span>)}
      {techs.length === 0 && <span className="text-danger">Chưa có KTV</span>}
      {editable && <Button variant="link" size="sm" className="justify-self-start" onClick={onEdit}>Sửa</Button>}
    </div>
  );
}

export function ShiftsPage() {
  const { isLead, isAdmin, userArea } = useWorkspace();
  const [week, setWeek] = useState(weekStart(today()));
  const [area, setArea] = useState<string>(AREAS.includes(userArea as (typeof AREAS)[number]) ? userArea : DEFAULT_AREA);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [absenceOpen, setAbsenceOpen] = useState(false);
  const areaCode = areaCodeOf(area);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const definitions = useShiftDefinitions().data?.filter(d => !d.retired) ?? [];
  const { shifts, absences, error, loading, saveShift, deleteShift, copyWeek, addAbsence, removeAbsence } = useShiftWeek(week, addDays(week, 6), areaCode);
  const { staff } = useStaff(isLead);
  // Trưởng ca chỉ xếp ca khu mình; admin mọi khu (backend cũng kiểm tra).
  const canEdit = isLead && (isAdmin || area === userArea);
  const now = today();

  const find = (date: string, def: ShiftDefinition) => shifts.find(s => s.date === date && s.shiftCode === def.code);
  const usedDefinitions = definitions.filter(d => d.code !== 'CA3' || shifts.some(s => s.shiftCode === d.code));

  return (
    <RequiresApi>
      <PageHeader
        title="Phân ca"
        description="Lịch trực của nhân sự theo khu. Khác với giờ vận hành của máy."
        actions={<>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="icon" aria-label="Tuần trước" onClick={() => setWeek(addDays(week, -7))}><ChevronLeft /></Button>
            <Button variant="outline" size="sm" onClick={() => setWeek(weekStart(today()))}>Tuần này</Button>
            <Button variant="outline" size="icon" aria-label="Tuần sau" onClick={() => setWeek(addDays(week, 7))}><ChevronRight /></Button>
          </div>
          <AreaSelect value={area} onChange={setArea} includeAll={false} />
          {canEdit && <Button variant="outline" onClick={() => void copyWeek(addDays(week, -7), week)}><Copy />Sao chép tuần trước</Button>}
          {canEdit && <Button variant="outline" onClick={() => setAbsenceOpen(true)}><UserMinus />Ghi nghỉ</Button>}
        </>}
      />
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}

      <Tabs defaultValue="roster" className="gap-0">
        <TabsList className="mb-4.5 w-full sm:w-fit">
          <TabsTrigger value="roster"><CalendarDays />Lịch ca · {formatDate(week)} – {formatDate(addDays(week, 6))}</TabsTrigger>
          <TabsTrigger value="absences">Nghỉ phép ({absences.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="roster">
          {loading ? <Skeleton className="h-72 w-full" /> : (
            <TableCard>
              <Table className="min-w-245 table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-30">Ca</TableHead>
                    {days.map(d => <TableHead key={d} aria-current={d === now ? 'date' : undefined}>{formatDayShort(d)}{d === now ? ' · hôm nay' : ''}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usedDefinitions.map(def => (
                    <TableRow key={def.code} className="align-top">
                      <TableCell><b className="block">{def.name}</b><span className="text-xs text-muted-foreground">{def.startTime}–{def.endTime}</span></TableCell>
                      {days.map(d => {
                        const shift = find(d, def);
                        const editable = canEdit && (shift ? shift.status !== 'ENDED' && !shift.handedOver : d >= now);
                        return (
                          <TableCell key={d} className="whitespace-normal">
                            <ShiftCell shift={shift} editable={editable} onEdit={() => setEditing({ date: d, definition: def, shift })} />
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </TabsContent>

        <TabsContent value="absences">
          <TableCard>
            {absences.length === 0 ? (
              <EmptyState icon={<UserMinus />} title="Không có ai nghỉ trong tuần này" />
            ) : (
              <Table className="min-w-170">
                <TableHeader>
                  <TableRow>
                    <TableHead>Nhân viên</TableHead>
                    <TableHead>Khu</TableHead>
                    <TableHead>Thời gian</TableHead>
                    <TableHead>Lý do</TableHead>
                    <TableHead>Người ghi</TableHead>
                    <TableHead><span className="sr-only">Thao tác</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {absences.map(a => (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{a.name}</TableCell>
                      <TableCell>{a.area ?? '—'}</TableCell>
                      <TableCell>{formatDate(a.startsOn)} – {formatDate(a.endsOn)}</TableCell>
                      <TableCell>{absenceReasonLabel[a.reason]}{a.note ? ` · ${a.note}` : ''}</TableCell>
                      <TableCell>{a.createdBy}</TableCell>
                      <TableCell>{canEdit && <Button variant="link" onClick={() => void removeAbsence(a.id)}>Xoá</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TableCard>
        </TabsContent>
      </Tabs>

      {editing && (
        <ShiftEditDialog
          key={`${editing.date}-${editing.definition.code}-${editing.shift?.id ?? 'new'}`}
          open
          onOpenChange={v => { if (!v) setEditing(null); }}
          areaCode={areaCode}
          areaName={area}
          date={editing.date}
          definition={editing.definition}
          shift={editing.shift}
          staff={staff}
          absences={absences}
          onSave={(leadId, techIds) => saveShift(editing.shift?.id ?? null, { areaCode, date: editing.date, shiftCode: editing.definition.code, leadId, techIds })}
          onDelete={() => (editing.shift ? deleteShift(editing.shift.id) : Promise.resolve(undefined))}
        />
      )}
      <AbsenceDialog open={absenceOpen} onOpenChange={setAbsenceOpen} staff={staff.filter(u => isAdmin || u.areaCode === areaCode)} onSave={addAbsence} />
    </RequiresApi>
  );
}
