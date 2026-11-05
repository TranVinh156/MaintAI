import { CalendarDays, ShieldAlert } from 'lucide-react';
import { useMyProfile, useMyShifts } from '@/app/management';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { SkillBadge } from '@/components/common/SkillBadge';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { addDays, formatDate, formatDayShort, today } from '@/lib/format';
import { absenceReasonLabel, shiftStatusLabel } from '@/lib/status';

/** Kỹ thuật viên: lịch ca 14 ngày tới, ngày nghỉ và chứng chỉ của mình. */
export function MyShiftsPage() {
  const from = addDays(today(), -1);
  const to = addDays(today(), 13);
  const { data, loading } = useMyShifts(from, to);
  const profile = useMyProfile().data;
  const expired = profile?.skills.filter(s => s.isSafetyCert && !s.valid) ?? [];

  return (
    <RequiresApi>
      <PageHeader title="Lịch ca của tôi" description="Ca trực 14 ngày tới, ngày nghỉ và chứng chỉ an toàn." />
      {expired.length > 0 && (
        <Alert variant="destructive" className="mb-4.5">
          <ShieldAlert />
          <AlertTitle>Chứng chỉ an toàn đã hết hạn: {expired.map(s => s.name).join(', ')}</AlertTitle>
          <AlertDescription>Bạn sẽ không tiếp nhận được công việc cần chứng chỉ này. Liên hệ trưởng ca để gia hạn.</AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader>
            <CardTitle>Ca trực</CardTitle>
            <CardDescription>{formatDate(from)} – {formatDate(to)}</CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !data ? <Skeleton className="h-40 w-full" /> : !data || data.shifts.length === 0 ? (
              <EmptyState icon={<CalendarDays />} title="Chưa được xếp ca" description="Trưởng ca chưa xếp bạn vào ca nào trong thời gian này." />
            ) : (
              <ul className="grid gap-2">
                {data.shifts.map(s => {
                  const me = s.members.find(m => m.role === 'LEAD');
                  const st = shiftStatusLabel[s.status];
                  return (
                    <li key={s.id} className="grid gap-1 rounded-md border bg-background px-3.5 py-3 text-[13px]">
                      <span className="flex flex-wrap items-center gap-2">
                        <b>{formatDayShort(s.date)} · {s.shiftName} {s.startTime}–{s.endTime}</b>
                        <span className="text-muted-foreground">{s.area}</span>
                        <ToneBadge tone={st.tone} size="sm" className="ml-auto">{st.label}</ToneBadge>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Trưởng ca: {me?.name ?? 'chưa có'} · Cùng ca: {s.members.filter(m => m.role === 'TECH').map(m => m.name).join(', ')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
        <div className="grid gap-5">
          <Card>
            <CardHeader><CardTitle>Chứng chỉ & kỹ năng</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {profile?.skills.map(s => <SkillBadge key={s.code} skill={s} size="default" />)}
              {profile && profile.skills.length === 0 && <span className="text-[13px] text-muted-foreground">Chưa có.</span>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Ngày nghỉ</CardTitle></CardHeader>
            <CardContent>
              {data && data.absences.length > 0 ? (
                <ul className="grid gap-1.5 text-[13px]">
                  {data.absences.map(a => <li key={a.id}>{formatDate(a.startsOn)} – {formatDate(a.endsOn)} · {absenceReasonLabel[a.reason]}</li>)}
                </ul>
              ) : <span className="text-[13px] text-muted-foreground">Không có ngày nghỉ.</span>}
            </CardContent>
          </Card>
        </div>
      </div>
    </RequiresApi>
  );
}
