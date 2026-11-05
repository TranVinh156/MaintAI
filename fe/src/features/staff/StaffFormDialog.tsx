import { useState, type FormEvent } from 'react';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { BackendRole, StaffInput, StaffUser } from '@/domain';
import { AREA_OPTIONS } from '@/lib/constants';
import { roleLabel } from '@/lib/status';

const NO_AREA = 'none';

interface StaffFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: StaffUser | null;
  onSave: (id: number | null, input: StaffInput) => Promise<unknown>;
}

/** Tạo / sửa tài khoản (admin). KTV đăng nhập bằng OTP (cần SĐT + khu); vai trò khác bằng mật khẩu. */
export function StaffFormDialog({ open, onOpenChange, user, onSave }: StaffFormDialogProps) {
  const [f, setF] = useState({
    fullName: user?.fullName ?? '', role: user?.role ?? ('technician' as BackendRole), areaCode: user?.areaCode ?? NO_AREA,
    phone: user?.phone ?? '', username: user?.username ?? '', password: '', employeeCode: user?.employeeCode ?? '',
    email: user?.email ?? '', jobTitle: user?.jobTitle ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF(prev => ({ ...prev, [k]: v }));
  const technician = f.role === 'technician';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!f.fullName.trim()) { setError('Nhập họ tên.'); return; }
    if (technician && (!f.phone.trim() || f.areaCode === NO_AREA)) { setError('Kỹ thuật viên cần số điện thoại và khu phụ trách.'); return; }
    if (!technician && !f.username.trim()) { setError('Vai trò này cần tên đăng nhập.'); return; }
    if (!technician && !user && f.password.length < 8) { setError('Mật khẩu ban đầu tối thiểu 8 ký tự.'); return; }
    if (f.password && f.password.length < 8) { setError('Mật khẩu tối thiểu 8 ký tự.'); return; }
    setError('');
    setBusy(true);
    const ok = await onSave(user?.id ?? null, {
      fullName: f.fullName.trim(), role: f.role, areaCode: f.areaCode === NO_AREA ? null : f.areaCode,
      phone: f.phone.trim() || null, username: f.username.trim() || null, password: f.password || null,
      employeeCode: f.employeeCode.trim() || null, email: f.email.trim() || null, jobTitle: f.jobTitle.trim() || null,
    });
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{user ? `Sửa ${user.fullName}` : 'Thêm nhân viên'}</DialogTitle>
          <DialogDescription>Mọi thay đổi tài khoản được ghi vào nhật ký kiểm toán.</DialogDescription>
        </DialogHeader>
        <form id="staff-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
          <Field label="Họ tên" htmlFor="s-name"><Input id="s-name" value={f.fullName} onChange={e => set('fullName')(e.target.value)} /></Field>
          <Field label="Mã nhân viên" htmlFor="s-code" hint="Chữ in hoa, số, gạch ngang.">
            <Input id="s-code" value={f.employeeCode} onChange={e => set('employeeCode')(e.target.value.toUpperCase())} placeholder="NV-0123" />
          </Field>
          <Field label="Vai trò" htmlFor="s-role">
            <Select value={f.role} onValueChange={set('role')}>
              <SelectTrigger id="s-role" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(roleLabel) as BackendRole[]).map(r => <SelectItem key={r} value={r}>{roleLabel[r]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Khu phụ trách" htmlFor="s-area">
            <Select value={f.areaCode} onValueChange={set('areaCode')}>
              <SelectTrigger id="s-area" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_AREA}>Không gán khu</SelectItem>
                {AREA_OPTIONS.map(a => <SelectItem key={a.code} value={a.code}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Số điện thoại" htmlFor="s-phone" hint={technician ? 'Dùng để đăng nhập bằng OTP.' : undefined}>
            <Input id="s-phone" inputMode="tel" value={f.phone} onChange={e => set('phone')(e.target.value)} placeholder="0900 000 000" />
          </Field>
          <Field label="Email" htmlFor="s-email"><Input id="s-email" type="email" value={f.email} onChange={e => set('email')(e.target.value)} /></Field>
          <Field label="Chức danh" htmlFor="s-title"><Input id="s-title" value={f.jobTitle} onChange={e => set('jobTitle')(e.target.value)} /></Field>
          <Field label="Tên đăng nhập" htmlFor="s-user" hint={technician ? 'Không bắt buộc với kỹ thuật viên.' : undefined}>
            <Input id="s-user" autoComplete="off" value={f.username} onChange={e => set('username')(e.target.value.toLowerCase())} />
          </Field>
          {!technician && (
            <Field label={user ? 'Mật khẩu mới' : 'Mật khẩu ban đầu'} htmlFor="s-pass" hint={user ? 'Để trống = giữ mật khẩu cũ.' : 'Tối thiểu 8 ký tự.'} className="sm:col-span-2">
              <Input id="s-pass" type="password" autoComplete="new-password" value={f.password} onChange={e => set('password')(e.target.value)} />
            </Field>
          )}
          {error && <p role="alert" className="text-xs text-danger sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button type="submit" form="staff-form" className="w-full sm:w-auto" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
