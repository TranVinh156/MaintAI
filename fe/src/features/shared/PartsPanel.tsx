import { useState, type FormEvent } from 'react';
import type { useWorkOrderDetail } from '@/app/management';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDateTime } from '@/lib/format';

type Detail = ReturnType<typeof useWorkOrderDetail>;

/** Phụ tùng đã xuất cho lệnh (sổ cái chỉ ghi thêm). canIssue: lệnh đang xử lý. */
export function PartsPanel({ detail, canIssue }: { detail: Detail; canIssue: boolean }) {
  const [partId, setPartId] = useState('');
  const [qty, setQty] = useState('1');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const part = detail.spareParts.find(p => String(p.id) === partId);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const n = Number(qty.replace(',', '.'));
    if (!part) { setError('Chọn phụ tùng.'); return; }
    if (!Number.isFinite(n) || n <= 0) { setError('Số lượng phải lớn hơn 0.'); return; }
    if (n > part.onHand) { setError(`Tồn kho chỉ còn ${part.onHand} ${part.unit}.`); return; }
    setError('');
    setBusy(true);
    const ok = await detail.issuePart(part.id, n);
    setBusy(false);
    if (ok) setQty('1');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Phụ tùng đã dùng</CardTitle>
        <CardDescription>Xuất kho gắn với công việc này.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {detail.parts.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Chưa xuất phụ tùng nào.</p>
        ) : (
          <ul className="grid gap-1.5 text-[13px]">
            {detail.parts.map((p, i) => (
              <li key={`${p.partId}-${i}`} className="flex flex-wrap justify-between gap-2 rounded-md border bg-background px-3 py-2">
                <span><b>{p.quantity} {p.unit}</b> · {p.name} <span className="text-muted-foreground">({p.sku})</span></span>
                <span className="text-muted-foreground">{p.actor} · {formatDateTime(p.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
        {canIssue && (
          <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end" onSubmit={submit} noValidate>
            <Field label="Phụ tùng" htmlFor="part-select">
              <Select value={partId} onValueChange={setPartId}>
                <SelectTrigger id="part-select" className="w-full"><SelectValue placeholder="Chọn phụ tùng" /></SelectTrigger>
                <SelectContent>
                  {detail.spareParts.map(p => (
                    <SelectItem key={p.id} value={String(p.id)} disabled={p.onHand <= 0}>{p.name} · còn {p.onHand} {p.unit}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Số lượng" htmlFor="part-qty">
              <Input id="part-qty" inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline" disabled={busy}>Xuất kho</Button>
            {error && <p role="alert" className="text-xs text-danger sm:col-span-3">{error}</p>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
