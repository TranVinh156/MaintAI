import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api, apiConfigured, setAccessToken } from '@/api';
import type { Alert, BackendRole, MaintenanceBriefPayload, MaintenanceReference, Priority, Role, WorkOrder } from '@/domain';
import { ALL_AREAS, DEFAULT_AREA } from '@/lib/constants';
import { createRefreshScheduler, isUrgentEvent } from '@/lib/live-refresh';
import { defaultChecklist, initialAlerts, initialMachines, initialMaintenanceBrief, initialWork } from '@/mocks/demo-data';

export type Page = 'overview' | 'alerts' | 'alert-detail' | 'checklist' | 'history' | 'tasks' | 'task-detail' | 'monitor'
  // Phân hệ quản lý
  | 'work-orders' | 'work-order-detail' | 'shifts' | 'machines' | 'machine-detail' | 'staff' | 'reports' | 'my-shifts';

/** Tab của trang máy. Chỉ "monitor" dùng được cho KTV (hồ sơ máy là API của trưởng ca). */
export type MachineTab = 'monitor' | 'info' | 'work' | 'alerts' | 'pm';

/** Nhãn nút "quay lại" trên trang máy, theo trang đã mở nó. */
const BACK_LABEL: Partial<Record<Page, string>> = {
  overview: 'Tổng quan', machines: 'Máy móc', monitor: 'Giám sát thiết bị', 'task-detail': 'Công việc',
  'work-order-detail': 'Công việc', 'alert-detail': 'Cảnh báo', alerts: 'Cảnh báo', tasks: 'Danh sách việc',
};

/** Sự kiện SSE làm mới dữ liệu (vận hành + quản lý). */
const REFRESH_EVENTS = ['reading.ingested', 'alert.updated', 'work_order.created', 'work_order.updated', 'brief.updated', 'machine.stale', 'shift.updated'];
/** Chu kỳ hỏi lại brief đang soạn (worker chờ LLM tối đa LLM_TIMEOUT_S, mặc định 60 s). */
const BRIEF_POLL_MS = 5000;
export type WorkflowDialog = 'assign' | 'escalate' | 'false' | 'finish';
export type DetailTab = 'checklist' | 'brief' | 'records';
export type FeedbackState = Record<string, string>;

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/**
 * Toàn bộ state + hành động của không gian làm việc (trưởng ca / kỹ thuật viên).
 * Trang & component đọc qua `useWorkspace()`; không tự giữ bản sao dữ liệu nghiệp vụ.
 */
function useWorkspaceState() {
  const navigate = useNavigate();
  const [role, setRole] = useState<Role | null>(null);
  const [backendRole, setBackendRole] = useState<BackendRole | null>(null);
  const [userName, setUserName] = useState('');
  const [userId, setUserId] = useState<number | null>(null);
  const [userArea, setUserArea] = useState(DEFAULT_AREA);
  /** Tăng mỗi khi có sự kiện SSE: các màn quản lý (app/management) tự tải lại theo giá trị này. */
  const [dataVersion, setDataVersion] = useState(0);
  const [workOrderCode, setWorkOrderCode] = useState<string | null>(null);
  const [assigneeToAssign, setAssigneeToAssign] = useState<{ id: number; name: string } | null>(null);
  const [priorityToAssign, setPriorityToAssign] = useState<Priority>(2);
  const [page, setPage] = useState<Page>('overview');
  const [machines, setMachines] = useState(initialMachines);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [orders, setOrders] = useState(initialWork);
  const [machineCode, setMachineCode] = useState<string | null>(null);
  const [machineTab, setMachineTab] = useState<MachineTab>('monitor');
  const [machineReturn, setMachineReturn] = useState<{ page: Page; path: string; label: string }>({ page: 'overview', path: '/truong-ca/tong-quan', label: 'Tổng quan' });
  const [expandedMonitorId, setExpandedMonitorId] = useState<string | null>(null);
  const [alertId, setAlertId] = useState('CB-0004');
  const [orderId, setOrderId] = useState('CV-0021');
  const [filterArea, setFilterArea] = useState(ALL_AREAS);
  const [alertFilter, setAlertFilter] = useState('Tất cả');
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<DetailTab>('checklist');
  const [dialog, setDialog] = useState<WorkflowDialog | null>(null);
  const [areaToAssign, setAreaToAssign] = useState(DEFAULT_AREA);
  const [assigning, setAssigning] = useState(false);
  const [checked, setChecked] = useState<string[]>(['check-1', 'check-2']);
  const [checklistOptions, setChecklistOptions] = useState(defaultChecklist);
  const [additionalInstructions, setAdditionalInstructions] = useState('');
  const [result, setResult] = useState('');
  const [falseReason, setFalseReason] = useState('');
  const [escalateNote, setEscalateNote] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>({});
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [referenceDocument, setReferenceDocument] = useState<MaintenanceReference | null>(null);
  const [apiError, setApiError] = useState('');
  const [maintenanceBrief, setMaintenanceBrief] = useState<MaintenanceBriefPayload>(initialMaintenanceBrief);
  const [briefLoading, setBriefLoading] = useState(false);
  const [regeneratingBrief, setRegeneratingBrief] = useState(false);
  const [briefError, setBriefError] = useState('');

  useEffect(() => {
    if (!role || !apiConfigured) return;
    let cancelled = false;
    setApiError('');
    setMachines([]);
    setAlerts([]);
    setOrders([]);
    Promise.all([api.getMachines(), api.getAlerts(), api.getWorkOrders()])
      .then(([nextMachines, nextAlerts, nextOrders]) => {
        if (cancelled) return;
        setMachines(nextMachines);
        setAlerts(nextAlerts);
        setOrders(nextOrders);
      })
      .catch((error: unknown) => {
        if (!cancelled) setApiError(errorMessage(error, 'Không tải được dữ liệu vận hành.'));
      });
    return () => { cancelled = true; };
  }, [role]);

  // id người dùng: để biết việc nào giao đích danh cho chính mình.
  useEffect(() => {
    if (!role || !apiConfigured) { setUserId(null); return; }
    api.getMyProfile().then(p => { setUserId(p.id); setUserName(p.fullName); }).catch(() => undefined);
  }, [role]);

  // Cảnh báo mới hiện ngay; sự kiện khác được gom lại (lịch tải lại: src/lib/live-refresh.ts).
  useEffect(() => {
    if (!role || !apiConfigured) return;
    let active = true;
    const scheduler = createRefreshScheduler(() => {
      setDataVersion(v => v + 1);
      return Promise.all([api.getMachines(), api.getAlerts(), api.getWorkOrders()])
        .then(([nextMachines, nextAlerts, nextOrders]) => {
          if (!active) return;
          setMachines(nextMachines); setAlerts(nextAlerts); setOrders(nextOrders);
        });
    });
    const source = new EventSource(api.eventsUrl());
    REFRESH_EVENTS.forEach(type => source.addEventListener(type, event =>
      scheduler.notify(isUrgentEvent(type, (event as MessageEvent).data))));
    return () => { active = false; scheduler.stop(); source.close(); };
  }, [role]);

  const currentAlert: Alert | undefined = alerts.find(a => a.id === alertId) ?? alerts[0];
  const currentOrder: WorkOrder | undefined = orders.find(o => o.id === orderId) ?? orders[0];

  useEffect(() => {
    if (!apiConfigured || role !== 'technician' || page !== 'task-detail' || detailTab !== 'brief' || !currentOrder) return;
    let cancelled = false;
    setBriefLoading(true);
    setBriefError('');
    setMaintenanceBrief({ recommendations: [], references: [] });
    api.getMaintenanceBrief(currentOrder.id)
      .then(data => { if (!cancelled) setMaintenanceBrief(data); })
      .catch((error: unknown) => { if (!cancelled) setBriefError(errorMessage(error, 'Không tải được hướng dẫn bảo trì.')); })
      .finally(() => { if (!cancelled) setBriefLoading(false); });
    return () => { cancelled = true; };
  }, [role, page, detailTab, currentOrder?.id]);

  // Brief đang soạn (lần đầu, hoặc soạn lại phía sau nội dung cũ): hỏi lại định kỳ tới khi worker xong (READY /
  // INSUFFICIENT_EVIDENCE / FALLBACK / ERROR), để KTV mở tab sớm vẫn thấy hướng dẫn hoặc thông báo thiếu bằng chứng.
  const inFlight = (s?: string) => s === 'PENDING' || s === 'GENERATING';
  const briefInFlight = inFlight(maintenanceBrief.status) || inFlight(maintenanceBrief.regeneration?.status);
  useEffect(() => {
    if (!apiConfigured || !briefInFlight || page !== 'task-detail' || detailTab !== 'brief' || !currentOrder) return;
    let cancelled = false;
    const orderId = currentOrder.id;
    const timer = window.setTimeout(() => {
      api.getMaintenanceBrief(orderId).then(data => { if (!cancelled) setMaintenanceBrief(data); }).catch(() => undefined);
    }, BRIEF_POLL_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [briefInFlight, maintenanceBrief, page, detailTab, currentOrder?.id]);

  const currentAssignment = currentAlert ? orders.find(o => o.alertId === currentAlert.id) : undefined;
  const assignmentLocked = Boolean(currentAssignment) || Boolean(currentAlert && currentAlert.status !== 'new');

  const filteredMachines = useMemo(
    () => machines.filter(m => (filterArea === ALL_AREAS || m.area === filterArea) && (!search || `${m.id} ${m.area}`.toLowerCase().includes(search.toLowerCase()))),
    [machines, filterArea, search],
  );
  const filteredAlerts = useMemo(
    () => alerts.filter(a =>
      (filterArea === ALL_AREAS || a.area === filterArea)
      && (!search || `${a.id} ${a.machineId} ${a.area}`.toLowerCase().includes(search.toLowerCase()))
      && (alertFilter === 'Tất cả' || (alertFilter === 'Đang chờ tiếp nhận' ? a.status === 'pending' || a.status === 'escalated' : alertFilter === 'Đã đóng' ? a.status === 'closed' : a.status === 'false-alarm'))),
    [alerts, filterArea, search, alertFilter],
  );

  // ---- Điều hướng ----
  const go = (next: Page, path?: string) => { setPage(next); setMobileNav(false); if (path) navigate(path); };

  /** profile: tên + vai trò backend từ phản hồi đăng nhập (admin thấy thêm thao tác quản trị). */
  const login = (r: Role, token?: string, area?: string, profile?: { name: string; role: BackendRole }) => {
    setAccessToken(token ?? null);
    setRole(r);
    setBackendRole(profile?.role ?? (r === 'supervisor' ? 'shift_lead' : 'technician'));
    setUserName(profile?.name ?? '');
    setUserArea(area ?? DEFAULT_AREA);
    setFilterArea(r === 'technician' ? (area ?? DEFAULT_AREA) : ALL_AREAS);
    setPage(r === 'supervisor' ? 'overview' : 'tasks');
    navigate(r === 'supervisor' ? '/truong-ca/tong-quan' : '/ky-thuat-vien/cong-viec');
  };
  const logout = () => { setAccessToken(null); setRole(null); setBackendRole(null); setMachineCode(null); setPage('overview'); navigate('/'); };
  const isAdmin = backendRole === 'admin';
  /** Trưởng ca / admin: tạo, giao, giao lại, huỷ công việc; xếp ca. */
  const isLead = backendRole === 'shift_lead' || backendRole === 'admin';

  /** Cập nhật/thêm một công việc vào danh sách chung ngay sau thao tác quản lý (SSE sẽ đồng bộ lại sau). */
  const upsertOrder = (order: WorkOrder) =>
    setOrders(prev => (prev.some(o => o.id === order.id) ? prev.map(o => (o.id === order.id ? order : o)) : [order, ...prev]));

  /** Trang máy (cả màn hình). Nhớ trang đang đứng để nút quay lại đưa về đúng chỗ. */
  const openMachine = (code: string, tab: MachineTab = 'monitor') => {
    if (page !== 'machine-detail') {
      setMachineReturn({ page, path: window.location.pathname, label: BACK_LABEL[page] ?? 'Quay lại' });
    }
    setMachineCode(code);
    setMachineTab(role === 'supervisor' ? tab : 'monitor');
    go('machine-detail', `${role === 'technician' ? '/ky-thuat-vien' : '/truong-ca'}/may-moc/${code}`);
  };
  const closeMachine = () => go(machineReturn.page, machineReturn.path);

  const openWorkOrder = (code: string) => {
    setWorkOrderCode(code);
    go('work-order-detail', `/truong-ca/cong-viec/${code}`);
  };

  const openAlert = (id: string) => {
    const assignment = orders.find(o => o.alertId === id);
    if (apiConfigured) {
      api.getAlertChecklist(id)
        .then(c => { setChecklistOptions(c.items); if (!assignment) setChecked(c.items.map(i => i.id)); })
        .catch(() => setChecklistOptions(defaultChecklist));
    }
    setAlertId(id);
    setAssigneeToAssign(null);
    setPriorityToAssign(2);
    setAreaToAssign(assignment?.area ?? alerts.find(a => a.id === id)?.area ?? DEFAULT_AREA);
    setAdditionalInstructions(assignment?.additionalInstructions ?? '');
    setChecked(assignment ? assignment.checklist.map(c => c.id) : checklistOptions.map(c => c.id));
    go('alert-detail', `/truong-ca/canh-bao/${id}`);
  };
  const openAlertForMachine = (machineId: string) => {
    const alert = alerts.find(x => x.machineId === machineId);
    if (alert) openAlert(alert.id);
  };
  const openChecklist = () => {
    if (!currentAlert) return;
    setAreaToAssign(currentAssignment?.area ?? currentAlert.assignedArea ?? currentAlert.area);
    setAdditionalInstructions(currentAssignment?.additionalInstructions ?? '');
    setChecked(currentAssignment ? currentAssignment.checklist.map(c => c.id) : checklistOptions.map(c => c.id));
    go('checklist', '/truong-ca/canh-bao/checklist');
  };
  const openTask = (order: WorkOrder) => {
    setOrderId(order.id);
    setChecked(order.checklist.filter(c => c.completed).map(c => c.id));
    setResult(order.result || '');
    go('task-detail', `/ky-thuat-vien/cong-viec/${order.id}`);
  };
  const toggleChecked = (id: string, value: boolean) => setChecked(prev => (value ? [...prev, id] : prev.filter(x => x !== id)));

  // ---- Hành động nghiệp vụ ----
  const setAlertStatus = (id: string | null, status: Alert['status'], assignedArea?: string) => {
    if (!id) return; // công việc thủ công / PM không gắn cảnh báo
    setAlerts(prev => prev.map(a => (a.id === id ? { ...a, status, assignedArea: assignedArea ?? a.assignedArea } : a)));
  };

  const assignWork = async () => {
    if (!currentAlert || assignmentLocked || assigning) return;
    if (checked.length === 0) { toast.error('Chọn ít nhất một mục trong checklist trước khi giao việc.'); return; }
    setAssigning(true);
    let createdOrder: WorkOrder;
    try {
      if (apiConfigured) {
        const response = await api.assignArea(currentAlert.id, areaToAssign, `Kiểm tra và xử lý ${currentAlert.machineId}`, checked,
          additionalInstructions.trim(), assigneeToAssign?.id ?? null, priorityToAssign);
        createdOrder = { ...response, additionalInstructions: response.additionalInstructions ?? additionalInstructions.trim() };
      } else {
        createdOrder = {
          id: `CV-${String(orders.length + 22).padStart(4, '0')}`,
          alertId: currentAlert.id,
          machineId: currentAlert.machineId,
          area: areaToAssign,
          title: `Kiểm tra và xử lý ${currentAlert.machineId}`,
          status: 'Chờ tiếp nhận',
          checklist: checklistOptions.flatMap(c => (checked.includes(c.id) ? [{ ...c, completed: false }] : [])),
          additionalInstructions: additionalInstructions.trim(),
          createdAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        };
      }
    } catch (e) { toast.error(errorMessage(e, 'Không thể giao việc.')); setAssigning(false); return; }
    setOrders(prev => [createdOrder, ...prev]);
    setAlertStatus(currentAlert.id, 'pending', areaToAssign);
    setDialog(null);
    setAssigning(false);
    setAdditionalInstructions(createdOrder.additionalInstructions ?? additionalInstructions.trim());
    toast.success(`Đã giao việc ${createdOrder.id} cho ${assigneeToAssign ? assigneeToAssign.name : areaToAssign}.`);
  };

  /** "Tạo lại hướng dẫn": gửi job mới rồi tải lại để nhận trạng thái soạn lại (vòng hỏi lại ở trên lo phần còn lại). */
  const regenerateBrief = async () => {
    if (!apiConfigured || !currentOrder) return;
    const orderId = currentOrder.id;
    setRegeneratingBrief(true);
    try {
      await api.regenerateMaintenanceBrief(orderId);
      setMaintenanceBrief(await api.getMaintenanceBrief(orderId));
      toast.success('Đã gửi yêu cầu soạn lại hướng dẫn.');
    } catch (e) {
      toast.error(errorMessage(e, 'Không thể yêu cầu soạn lại hướng dẫn.'));
    } finally {
      setRegeneratingBrief(false);
    }
  };

  const acknowledge = async () => {
    if (!currentOrder) return;
    let updated: WorkOrder;
    try { updated = apiConfigured ? await api.acknowledgeWork(currentOrder.id) : { ...currentOrder, status: 'Đang xử lý' }; }
    catch (e) { toast.error(errorMessage(e, 'Không thể tiếp nhận việc.')); return; }
    setOrders(prev => prev.map(o => (o.id === currentOrder.id ? updated : o)));
    setAlertStatus(currentOrder.alertId, 'acknowledged');
    toast.success('Đã tiếp nhận công việc.');
  };

  const complete = async () => {
    if (!currentOrder) return;
    if (!result.trim()) { toast.error('Nhập kết quả kiểm tra trước khi hoàn tất.'); return; }
    if (currentOrder.checklist.some(c => !checked.includes(c.id))) { toast.error('Hoàn tất các mục kiểm tra được giao trước.'); return; }
    let updated: WorkOrder;
    try { updated = apiConfigured ? await api.completeWork(currentOrder.id, { result, completedChecklist: checked }) : { ...currentOrder, status: 'Đã hoàn tất', result }; }
    catch (e) { toast.error(errorMessage(e, 'Không thể lưu kết quả.')); return; }
    setOrders(prev => prev.map(o => (o.id === currentOrder.id ? updated : o)));
    setAlertStatus(currentOrder.alertId, 'closed');
    setDialog(null);
    setPage('history');
    toast.success('Đã lưu kết quả và đóng cảnh báo.');
  };

  const markFalse = async () => {
    if (!currentOrder) return;
    if (!falseReason.trim()) { toast.error('Nhập lý do đánh dấu cảnh báo sai.'); return; }
    try { if (apiConfigured) await api.markFalseAlert(currentOrder.id, falseReason); }
    catch (e) { toast.error(errorMessage(e, 'Không thể cập nhật cảnh báo.')); return; }
    setOrders(prev => prev.map(o => (o.id === currentOrder.id ? { ...o, status: 'Cảnh báo sai', result: falseReason } : o)));
    setAlertStatus(currentOrder.alertId, 'false-alarm');
    setDialog(null);
    setPage('history');
    toast.success('Đã ghi nhận cảnh báo sai.');
  };

  const escalate = async () => {
    if (!currentAlert) return;
    try { if (apiConfigured) await api.escalateAlert(currentAlert.id, escalateNote); }
    catch (e) { toast.error(errorMessage(e, 'Không thể chuyển cấp cảnh báo.')); return; }
    setAlertStatus(currentAlert.id, 'escalated');
    setDialog(null);
    setEscalateNote('');
    toast.success('Đã chuyển cấp. Cảnh báo đang chờ tiếp nhận.');
  };

  const submitRecommendationFeedback = async () => {
    if (!currentOrder) return;
    const items = maintenanceBrief.recommendations.map(({ id }) => ({
      recommendationId: id,
      decision: feedback[id] === 'yes' ? 'accepted' as const : feedback[id] === 'no' ? 'rejected' as const : null,
      note: feedback[`${id}-note`]?.trim() ?? '',
    })).filter(item => item.decision !== null || item.note.length > 0);
    if (items.length === 0) { toast.error('Hãy chọn mức độ phù hợp hoặc ghi chú cho ít nhất một khuyến nghị.'); return; }
    setSavingFeedback(true);
    try {
      if (apiConfigured) await api.sendRecommendationFeedback(currentOrder.id, items);
      setFeedbackSubmitted(true);
      toast.success('Đã ghi nhận phản hồi về hướng dẫn bảo trì.');
    } catch (e) { toast.error(errorMessage(e, 'Không thể gửi phản hồi.')); }
    finally { setSavingFeedback(false); }
  };

  return {
    // phiên
    role, backendRole, userName, userId, isAdmin, isLead, userArea, login, logout, dataVersion,
    // điều hướng
    page, go, mobileNav, setMobileNav, workOrderCode, openWorkOrder,
    machineCode, machineTab, setMachineTab, machineReturn, openMachine, closeMachine,
    // dữ liệu
    machines, alerts, orders, filteredMachines, filteredAlerts, apiError, upsertOrder,
    // bộ lọc
    filterArea, setFilterArea, alertFilter, setAlertFilter, search, setSearch,
    // lựa chọn hiện tại
    expandedMonitorId, setExpandedMonitorId,
    currentAlert, currentOrder, currentAssignment, assignmentLocked,
    openAlert, openAlertForMachine, openChecklist, openTask,
    // checklist & giao việc
    checked, toggleChecked, checklistOptions, additionalInstructions, setAdditionalInstructions,
    areaToAssign, setAreaToAssign, assigning, assignWork,
    assigneeToAssign, setAssigneeToAssign, priorityToAssign, setPriorityToAssign,
    // xử lý công việc
    detailTab, setDetailTab, result, setResult, falseReason, setFalseReason, escalateNote, setEscalateNote,
    acknowledge, complete, markFalse, escalate,
    // hộp thoại
    dialog, setDialog, referenceDocument, setReferenceDocument,
    // hướng dẫn bảo trì
    maintenanceBrief, briefLoading, briefError, feedback, setFeedback, feedbackSubmitted, savingFeedback, submitRecommendationFeedback,
    regenerateBrief, regeneratingBrief,
  };
}

export type Workspace = ReturnType<typeof useWorkspaceState>;
const WorkspaceContext = createContext<Workspace | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const value = useWorkspaceState();
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace phải được dùng bên trong <WorkspaceProvider>.');
  return context;
}
