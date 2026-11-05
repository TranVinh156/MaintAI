import type { ComponentType } from 'react';
import { useWorkspace, WorkspaceProvider, type Page } from '@/app/workspace';
import { AppShell } from '@/components/layout/AppShell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Toaster } from '@/components/ui/sonner';
import { AlertDetailPage } from '@/features/alerts/AlertDetailPage';
import { AlertsPage } from '@/features/alerts/AlertsPage';
import { ChecklistPage } from '@/features/alerts/ChecklistPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { HistoryPage } from '@/features/history/HistoryPage';
import { MonitorPage } from '@/features/monitor/MonitorPage';
import { OverviewPage } from '@/features/overview/OverviewPage';
import { ReferenceDialog } from '@/features/reference/ReferenceDialog';
import { TaskDetailPage } from '@/features/tasks/TaskDetailPage';
import { TaskListPage } from '@/features/tasks/TaskListPage';
import { WorkflowDialog } from '@/features/workflow/WorkflowDialog';
import { MachineDetailPage } from '@/features/machines/MachineDetailPage';
import { MachinesPage } from '@/features/machines/MachinesPage';
import { MyShiftsPage } from '@/features/my-shifts/MyShiftsPage';
import { ShiftReportPage } from '@/features/reports/ShiftReportPage';
import { ShiftsPage } from '@/features/shifts/ShiftsPage';
import { StaffPage } from '@/features/staff/StaffPage';
import { WorkOrderDetailPage } from '@/features/work-orders/WorkOrderDetailPage';
import { WorkOrdersPage } from '@/features/work-orders/WorkOrdersPage';

const PAGES: Record<Page, ComponentType> = {
  overview: OverviewPage,
  alerts: AlertsPage,
  'alert-detail': AlertDetailPage,
  checklist: ChecklistPage,
  history: HistoryPage,
  tasks: TaskListPage,
  'task-detail': TaskDetailPage,
  monitor: MonitorPage,
  'work-orders': WorkOrdersPage,
  'work-order-detail': WorkOrderDetailPage,
  shifts: ShiftsPage,
  machines: MachinesPage,
  'machine-detail': MachineDetailPage,
  staff: StaffPage,
  reports: ShiftReportPage,
  'my-shifts': MyShiftsPage,
};

function Workspace() {
  const { role, page, apiError } = useWorkspace();
  if (!role) return <LoginPage />;
  const CurrentPage = PAGES[page] ?? OverviewPage;
  return (
    <>
      <AppShell>
        {apiError && (
          <Alert variant="destructive" className="mb-5">
            <AlertTitle>Không thể tải dữ liệu từ máy chủ.</AlertTitle>
            <AlertDescription>{apiError}</AlertDescription>
          </Alert>
        )}
        <CurrentPage />
      </AppShell>
      <WorkflowDialog />
      <ReferenceDialog />
    </>
  );
}

export default function App() {
  return (
    <WorkspaceProvider>
      <Workspace />
      <Toaster />
    </WorkspaceProvider>
  );
}
