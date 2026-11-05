import { useState, type FormEvent } from 'react';
import type { useWorkOrderDetail } from '@/app/management';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatDateTime, formatMinutes, fromLocalInput, toLocalInput } from '@/lib/format';

type Detail = ReturnType<typeof useWorkOrderDetail>;

/** Giờ công của lệnh (V007, chỉ ghi thêm). canLog: người thực hiện hoặc trưởng ca, lệnh đã tiếp nhận. */
export function LaborPanel({ detail, canLog, mobileCompact = false }: { detail: Detail; canLog: boolean; mobileCompact?: boolean }) {
  const now = new Date();
  const [start, setStart] = useState(toLocalInput(new Date(now.getTime() - 60 * 60_000).toISOString()));
  const [end, setEnd] = useState(toLocalInput(now.toISOString()));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mobileDateTimeFields = (value: string, setValue: (value: string) => void, id: string, label: string) => {
    const [date = '', time = ''] = value.split('T');
    const setDate = (nextDate: string) => setValue(nextDate ? `${nextDate}T${time || '00:00'}` : '');
    const setTime = (nextTime: string) => setValue(date ? `${date}T${nextTime || '00:00'}` : '');

    return (
      <Field label={label} htmlFor={`${id}-date-mobile`}>
        <div className="grid min-w-0 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
          <Input id={`${id}-date-mobile`} type="date" aria-label={`Ngày ${label.toLowerCase()}`} value={date} onChange={e => setDate(e.target.value)} />
          <Input id={`${id}-time-mobile`} type="time" aria-label={`Giờ ${label.toLowerCase()}`} value={time} onChange={e => setTime(e.target.value)} />
        </div>
      </Field>
    );
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const s = fromLocalInput(start);
    const e = fromLocalInput(end);
    if (!s || !e || new Date(e) <= new Date(s)) { setError('Giờ kết thúc phải sau giờ bắt đầu.'); return; }
    if (new Date(e).getTime() > Date.now() + 5 * 60_000) { setError('Không ghi giờ công cho thời điểm trong tương lai.'); return; }
    setError('');
    setBusy(true);
    const ok = await detail.addLabor(s, e, note.trim() || undefined);
    setBusy(false);
    if (ok) setNote('');
  };

  const entries = detail.labor?.entries ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Giờ công</CardTitle>
        <CardDescription>Tổng {formatMinutes(detail.labor?.totalMinutes ?? 0)}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {entries.length > 0 && (
          <ul className="grid gap-1.5 text-[13px]">
            {entries.map(l => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                <span><b>{l.user}</b> · {formatDateTime(l.startedAt)} – {formatDateTime(l.endedAt)}</span>
                <span className="text-muted-foreground">{formatMinutes(l.minutes)}{l.note ? ` · ${l.note}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {canLog && (
          <form className={mobileCompact ? 'grid min-w-0 gap-3 sm:grid-cols-2' : 'grid gap-3 sm:grid-cols-2'} onSubmit={submit} noValidate>
            {mobileCompact ? <>
              <div className="grid min-w-0 gap-3 sm:hidden">
                {mobileDateTimeFields(start, setStart, 'labor-start', 'Bắt đầu')}
                {mobileDateTimeFields(end, setEnd, 'labor-end', 'Kết thúc')}
              </div>
              <div className="hidden sm:block">
                <Field label="Bắt đầu" htmlFor="labor-start">
                  <Input id="labor-start" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} />
                </Field>
              </div>
              <div className="hidden sm:block">
                <Field label="Kết thúc" htmlFor="labor-end">
                  <Input id="labor-end" type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} />
                </Field>
              </div>
            </> : <>
              <Field label="Bắt đầu" htmlFor="labor-start">
                <Input id="labor-start" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} />
              </Field>
              <Field label="Kết thúc" htmlFor="labor-end">
                <Input id="labor-end" type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} />
              </Field>
            </>}
            <Field label="Ghi chú" htmlFor="labor-note" className="sm:col-span-2">
              <Input id="labor-note" value={note} onChange={e => setNote(e.target.value)} placeholder="Việc đã làm trong khoảng này" />
            </Field>
            {error && <p role="alert" className="text-xs text-danger sm:col-span-2">{error}</p>}
            <Button type="submit" variant="outline" disabled={busy} className="sm:col-span-2 sm:justify-self-start">Ghi giờ công</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
