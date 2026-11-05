import type { ReactNode } from 'react';
import { AlertTriangle, BarChart3, CalendarDays, ClipboardList, Clock3, FileClock, LayoutDashboard, ListChecks, LogOut, Menu, Server, Users, type LucideIcon } from 'lucide-react';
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
  { id: 'history', label: 'Lịch sử xử lý', icon: Clock3, path: '/ky-thuat-vien/lich-su' },
];

/** Trang con thuộc mục điều hướng nào (để tô sáng mục cha). */
const navParent: Partial<Record<Page, Page>> = {
  'alert-detail': 'alerts', checklist: 'alerts', 'task-detail': 'tasks', 'work-order-detail': 'work-orders',
};

/** Ca đang diễn ra ở khu của người dùng (từ lịch ca thật), hoặc "Toàn nhà máy" với vai trò không gắn khu. */
function useShiftLabel() {
  const { userArea } = useWorkspace();
  const { current } = useCurrentShifts();
  const mine = current.find(c => c.area === userArea);
  const shift = mine?.shift ? `${mine.shift.shiftName} · ${mine.shift.startTime}–${mine.shift.endTime}` : apiConfigured ? 'Ngoài ca' : 'Ca 2 · 14:00–22:00';
  return shift;
}

function SidebarContent() {
  const { role, page, go, logout, isLead, machineReturn } = useWorkspace();
  const shift = useShiftLabel();
  const items = (role === 'supervisor' ? supervisorNav : technicianNav).filter(i => !i.leadsOnly || isLead);
  // Trang máy thuộc về mục đã mở nó (Tổng quan, Máy móc, Giám sát…).
  const from = page === 'machine-detail' ? machineReturn.page : page;
  const activeNav = navParent[from] ?? from;
  return (
    <div className="flex h-full flex-col px-4 pt-5.5 pb-4.5">
      <div className="mb-3.5 text-[19px] font-semibold tracking-[-.4px]">{role === 'supervisor' ? 'Bảng điều khiển' : 'Bảng công việc'}</div>
      <nav aria-label="Điều hướng chính" className="grid gap-1.5">
        {items.map(({ id, label, icon: Icon, path }) => (
          <button
            key={id}
            type="button"
            aria-current={activeNav === id ? 'page' : undefined}
            onClick={() => go(id, path)}
            className={cn(
              'flex h-11.5 items-center gap-2.5 rounded-md px-3 text-left text-sm font-normal text-sidebar-foreground transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-sidebar-ring',
              activeNav === id && 'bg-sidebar-primary font-medium text-sidebar-primary-foreground hover:bg-sidebar-primary',
            )}
          >
            <Icon className="size-4.5 text-sidebar-icon" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div role="group" aria-label="Ca làm việc hiện tại" className="mt-5 flex items-center gap-2.5 rounded-md border border-sidebar-border bg-background px-3 py-3 text-[13px] text-sidebar-foreground">
        <Clock3 className="size-4 shrink-0 text-sidebar-icon" />
        <span className="font-medium">{shift}</span>
      </div>
      <div className="flex-1" />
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
  const displayName = userName || (role === 'supervisor' ? 'Trưởng ca' : 'Kỹ thuật viên');
  return (
    <div className="min-h-screen bg-background">
      <header className="app-topbar sticky top-0 z-40 flex h-16 items-center text-white">
        <div className="flex h-full w-auto shrink-0 items-center gap-2.5 px-3 sm:px-4 md:w-58">
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              'text-white hover:bg-white/12 hover:text-white md:hidden',
              role === 'technician' && 'size-9 border-white/35 bg-transparent focus-visible:ring-white/60',
            )}
            aria-label="Mở điều hướng"
            onClick={() => setMobileNav(true)}
          >
            <Menu className="size-5" />
          </Button>
          <Brand inverse className={cn('text-[34px] tracking-[-.4px]', role === 'technician' && 'hidden md:inline-flex')} />
        </div>

        {role === 'technician' && (
          <Brand inverse className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 gap-[.02em] text-[32px] tracking-[-.4px] md:hidden" />
        )}

        <div className="ml-auto flex min-w-0 items-center gap-3 px-3 sm:gap-4 sm:px-5 md:px-6 xl:px-8">
          <Avatar className="size-9 border border-white/30 bg-white/15 ring-2 ring-white/10">
            <AvatarFallback className="bg-transparent text-white">{initials}</AvatarFallback>
          </Avatar>
          <div className="hidden min-w-0 grid gap-0.5 text-xs sm:grid">
            <b className="max-w-40 truncate font-medium">{displayName}</b>
            <span className="text-[11px] text-white/75">{backendRole ? roleLabel[backendRole] : ''}</span>
          </div>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-4rem)]">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-58 flex-none border-r border-sidebar-border bg-sidebar md:block">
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
          <main className="mx-auto max-w-[1760px] px-3.5 pt-5.5 pb-8 sm:px-5 sm:pt-7 sm:pb-8 xl:px-[clamp(20px,2.4vw,38px)]">{children}</main>
        </div>
      </div>
    </div>
  );
}
