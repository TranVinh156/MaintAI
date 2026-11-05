import { useState, type FormEvent } from 'react';
import { UserCog, Wrench } from 'lucide-react';
import { api, apiConfigured } from '@/api';
import { useWorkspace } from '@/app/workspace';
import type { Role } from '@/domain';
import { Brand } from '@/components/common/Brand';
import { Field } from '@/components/common/Field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export function LoginPage() {
  const { login } = useWorkspace();
  const [role, setRole] = useState<Role>('supervisor');
  const [stage, setStage] = useState<'credentials' | 'otp'>('credentials');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const switchRole = (next: Role) => { setRole(next); setStage('credentials'); setError(''); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (role === 'supervisor') {
        if (!username || !password) throw new Error('Nhập tên đăng nhập và mật khẩu để tiếp tục.');
        const session = apiConfigured ? await api.loginSupervisor(username, password) : undefined;
        login(role, session?.accessToken, undefined, session?.user);
      } else if (stage === 'credentials') {
        if (!/^\+?[0-9 ]{9,15}$/.test(phone.trim())) throw new Error('Nhập số điện thoại hợp lệ.');
        if (apiConfigured) await api.requestTechnicianOtp(phone.trim());
        setNotice(apiConfigured ? 'Mã xác thực đã được gửi.' : 'Chế độ xem thử: dùng mã 123456 để tiếp tục.');
        setStage('otp');
      } else {
        if (code !== '123456' && !apiConfigured) throw new Error('Mã xác thực chưa đúng. Vui lòng thử lại.');
        const session = apiConfigured ? await api.verifyTechnicianOtp(phone.trim(), code) : undefined;
        login(role, session?.accessToken, session?.user.area, session?.user);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể đăng nhập. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  };

  const submitLabel = busy ? 'Đang xử lý…' : role === 'supervisor' ? 'Đăng nhập' : stage === 'credentials' ? 'Nhận mã OTP' : 'Xác nhận và đăng nhập';

  return (
    <main className="grid min-h-screen place-items-center bg-card p-3.5 sm:p-7">
      <section className="w-full max-w-[480px] rounded-[20px] border bg-background px-5 py-6.5 shadow-raised sm:rounded-[26px] sm:px-9 sm:py-8.5">
        <Brand />
        <span className="mt-2 block text-[13px] text-muted-foreground">Hỗ trợ bảo trì thiết bị</span>
        <div className="mt-8.5 mb-5 sm:mt-10.5 sm:mb-5.5">
          <h1 className="mb-2 text-[25px] font-semibold tracking-[-.8px] sm:text-[29px]">Đăng nhập</h1>
          <p className="text-sm leading-normal text-muted-foreground">Chọn vai trò để mở đúng không gian làm việc của bạn.</p>
        </div>

        <Tabs value={role} onValueChange={v => switchRole(v as Role)} className="mb-6">
          <TabsList variant="accent" aria-label="Chọn vai trò">
            <TabsTrigger value="supervisor"><UserCog />Trưởng ca</TabsTrigger>
            <TabsTrigger value="technician"><Wrench />Kỹ thuật viên</TabsTrigger>
          </TabsList>
        </Tabs>

        <form className="grid gap-4" onSubmit={submit} noValidate>
          {role === 'supervisor' ? (
            <>
              <Field label="Tên đăng nhập" htmlFor="username">
                <Input id="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="Nhập tên đăng nhập" />
              </Field>
              <Field label="Mật khẩu" htmlFor="password">
                <Input id="password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Nhập mật khẩu" />
              </Field>
            </>
          ) : stage === 'credentials' ? (
            <Field label="Số điện thoại" htmlFor="phone">
              <Input id="phone" type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="Nhập số điện thoại" />
            </Field>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Nhập mã 6 chữ số gửi đến số điện thoại của bạn.</p>
              <Field label="Mã xác thực" htmlFor="otp">
                <Input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" />
              </Field>
            </>
          )}

          {error && <p className="text-[13px] text-danger" role="alert">{error}</p>}
          {notice && stage === 'otp' && (
            <Alert variant="success" role="status" className="py-2.5">
              <AlertDescription className="text-success">{notice}</AlertDescription>
            </Alert>
          )}

          <Button type="submit" className="w-full" disabled={busy}>{submitLabel}</Button>
          {role === 'technician' && stage === 'otp' && (
            <Button variant="outline" className="w-full" onClick={() => { setStage('credentials'); setCode(''); setNotice(''); }}>
              Đổi số điện thoại
            </Button>
          )}
        </form>
        <p className="mt-4.5 text-center text-sm text-muted-foreground">Truy cập được bảo vệ theo vai trò.</p>
      </section>
    </main>
  );
}
