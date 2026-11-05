import type { ReactNode } from 'react';
import { Activity, AlertTriangle, BarChart3, CalendarDays, ClipboardList, Clock3, FileClock, LayoutDashboard, ListChecks, LogOut, Menu, Server, Users, type LucideIcon } from 'lucide-react';
import { apiConfigured } from '@/api';
import { useCurrentShifts } from '@/app/management';
import { useWorkspace, type Page } from '@/app/workspace';
import { Brand } from '@/components/common/Brand';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { roleLabel } from '@/lib/status';
import { cn } from '@/lib/utils';

interface NavItem { id: Page; label: string; icon: LucideIcon; path: string; leadsOnly?: boolean }

const supervisorNav: NavItem[] = [
  { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard, path: '/truong-ca/tong-quan' },
  { id: 'alerts', label: 'Cảnh báo', icon: AlertTriangle, path: '/truong-ca/canh-bao' },
  { id: 'work-orders', label: 'Công việc', icon: ListChecks, path: '/truong-ca/cong-viec' },
  { id: 'shifts', label: 'Phân ca', icon: CalendarDays, path: '/truong-ca/phan-ca' },
  { id: 'machines', label: 'Máy móc', icon: Server, path: '/truong-ca/may-moc' },
  { id: 'staff', label: 'Nhân viên', icon: Users, path: '/truong-ca/nhan-vien', leadsOnly: true },
  { id: 'reports', label: 'Báo cáo ca', icon: BarChart3, path: '/truong-ca/bao-cao' },
  { id: 'history', label: 'Lịch sử cảnh báo', icon: FileClock, path: '/truong-ca/lich-su' },
];
const technicianNav: NavItem[] = [
  { id: 'tasks', label: 'Danh sách việc', icon: ClipboardList, path: '/ky-thuat-vien/cong-viec' },
  { id: 'my-shifts', label: 'Lịch ca của tôi', icon: CalendarDays, path: '/ky-thuat-vien/lich-ca' },
  { id: 'monitor', label: 'Giám sát thiết bị', icon: Activity, path: '/ky-thuat-vien/giam-sat' },
  { id: 'history', label: 'Lịch sử xử lý', icon: Clock3, path: '/ky-thuat-vien/lich-su' },
];

/** Trang con thuộc mục điều hướng nào (để tô sáng mục cha). */
const navParent: Partial<Record<Page, Page>> = {
  'alert-detail': 'alerts', checklist: 'alerts', 'task-detail': 'tasks', 'work-order-detail': 'work-orders',
};

/** Ca đang diễn ra ở khu của người dùng (từ lịch ca thật), hoặc "Toàn nhà máy" với vai trò không gắn khu. */
function useShiftLabel() {
  const { role, userArea, backendRole } = useWorkspace();
  const { current } = useCurrentShifts();
  const plantWide = role === 'supervisor' && backendRole !== 'shift_lead';
  const mine = current.find(c => c.area === userArea);
  const shift = mine?.shift ? `${mine.shift.shiftName} · ${mine.shift.startTime}–${mine.shift.endTime}` : apiConfigured ? 'Ngoài ca' : 'Ca 2 · 14:00–22:00';
  return { shift, scope: plantWide ? 'Toàn nhà máy' : userArea };
}

function SidebarContent() {
  const { role, page, go, logout, isLead, machineReturn } = useWorkspace();
  const items = (role === 'supervisor' ? supervisorNav : technicianNav).filter(i => !i.leadsOnly || isLead);
  // Trang máy thuộc về mục đã mở nó (Tổng quan, Máy móc, Giám sát…).
  const from = page === 'machine-detail' ? machineReturn.page : page;
  const activeNav = navParent[from] ?? from;
  const { shift, scope } = useShiftLabel();
  return (
    <div className="flex h-full flex-col px-4 pt-5.5 pb-4.5">
      <div className="mb-8.5 grid gap-4">
        <Brand />
        <span className="text-[13px] text-muted-foreground">Hỗ trợ bảo trì thiết bị</span>
      </div>
      <div className="mb-3.5 text-[19px] font-semibold tracking-[-.4px]">{role === 'supervisor' ? 'Bảng điều khiển' : 'Bảng công việc'}</div>
      <nav aria-label="Điều hướng chính" className="grid gap-1.5">
        {items.map(({ id, label, icon: Icon, path }) => (
          <button
            key={id}
            type="button"
            aria-current={activeNav === id ? 'page' : undefined}
            onClick={() => go(id, path)}
            className={cn(
              'flex h-11.5 items-center gap-2.5 rounded-full px-3 text-left text-sm font-medium text-sidebar-foreground transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-sidebar-ring',
              activeNav === id && 'bg-sidebar-primary font-semibold text-sidebar-primary-foreground hover:bg-sidebar-primary',
            )}
          >
            <Icon className="size-4.5" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="flex-1" />
      <div className="mb-3 grid gap-1.5 rounded-lg border bg-background px-3 py-3.5 text-[13px]">
        <b>{shift}</b>
        <span className="text-muted-foreground">{scope}</span>
      </div>
      <Button variant="outline" size="sm" className="h-11 bg-transparent" onClick={logout}>
        <LogOut />
        Đăng xuất
      </Button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { role, mobileNav, setMobileNav, userName, backendRole } = useWorkspace();
  const initials = userName ? userName.split(' ').slice(-2).map(w => w[0]).join('').toUpperCase() : role === 'supervisor' ? 'TC' : 'KS';
  return (
    <div className="flex min-h-screen bg-background">
      <aside className="sticky top-0 hidden h-screen w-58 flex-none border-r border-sidebar-border bg-sidebar md:block">
        <SidebarContent />
      </aside>

      <Sheet open={mobileNav} onOpenChange={setMobileNav}>
        <SheetContent side="left" showCloseButton={false} className="w-58 border-sidebar-border bg-sidebar p-0 md:hidden">
          <SheetTitle className="sr-only">Điều hướng</SheetTitle>
          <SheetDescription className="sr-only">Chọn trang làm việc</SheetDescription>
          <SidebarContent />
        </SheetContent>
      </Sheet>

      <div className="min-w-0 flex-1">
        <header className="flex h-16 items-center gap-3 border-b bg-background px-4.5 md:px-7.5">
          <Button variant="outline" size="icon" className="md:hidden" aria-label="Mở điều hướng" onClick={() => setMobileNav(true)}>
            <Menu className="size-5" />
          </Button>
          <div className="flex-1" />
          <Avatar>
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <div className="grid gap-0.5 text-[11px] sm:text-xs">
            <b>{userName || (role === 'supervisor' ? 'Trưởng ca' : 'Kỹ thuật viên')}</b>
            <span className="text-muted-foreground">{backendRole ? roleLabel[backendRole] : ''}</span>
          </div>
        </header>
        <main className="mx-auto max-w-[1760px] px-3.5 pt-5.5 pb-8 sm:px-5 sm:pt-7 sm:pb-8 xl:px-[clamp(20px,2.4vw,38px)]">{children}</main>
      </div>
    </div>
  );
}
