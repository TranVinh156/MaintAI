import { useEffect, useMemo, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowLeft, ArrowRight, Bell, BookOpen, Check, CheckCircle2,
  ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Clock3,
  FileClock, LayoutDashboard, LogOut, MapPin, Menu, Search,
  ShieldAlert, UserCog, Wrench, X,
} from 'lucide-react';
import { api, apiConfigured, setAccessToken } from './api';
import type { Alert, Machine, MachineStatus, MaintenanceBriefPayload, MaintenanceReference, Role, WorkOrder } from './domain';

const areas = ['Khu A', 'Khu B', 'Khu C', 'Khu D'];
const checklistLabels = [
  'Đối chiếu tình trạng dụng cụ cắt.',
  'Ghi nhận độ mòn và dấu hiệu bất thường.',
  'So sánh mô-men xoắn và tốc độ quay.',
  'Lưu kết quả quan sát vào cảnh báo.',
];
const maintenanceRecommendations = [
  { id: 'rec-1', title: 'Kiểm tra độ mòn dụng cụ cắt', body: 'Đối chiếu mép cắt và ghi nhận mức độ mòn trước khi vận hành lại.', referenceId: 'ref-tool-wear' },
  { id: 'rec-2', title: 'Kiểm tra mô-men xoắn', body: 'So sánh mô-men đo được với ngưỡng vận hành của máy.', referenceId: 'ref-torque' },
  { id: 'rec-3', title: 'Xác nhận thông số sau xử lý', body: 'Chạy thử có kiểm soát và ghi lại nhiệt độ cùng tốc độ quay.', referenceId: 'ref-post-service' },
];
const referenceExamples: Record<string, MaintenanceReference> = {
  'rec-1': { id: 'ref-tool-wear', documentTitle: 'Sổ tay bảo trì máy CNC', section: 'Mục 4.2 · Kiểm tra độ mòn dụng cụ', page: '18', excerpt: 'Ghi nhận chỉ số độ mòn dụng cụ và tình trạng mép cắt. Đối chiếu kết quả với giới hạn kỹ thuật áp dụng cho đúng model máy; lưu lại quan sát trong phiếu công việc.', sourceLabel: 'Trích từ sổ tay bảo trì', version: 'Bản mẫu 1.0', keyPoints: ['Ghi lại chỉ số độ mòn hiển thị của máy.', 'Mô tả dấu hiệu quan sát được trên dụng cụ.', 'Đối chiếu giới hạn theo tài liệu của model máy.'], recommendationTitle: 'Kiểm tra độ mòn dụng cụ cắt', isSample: true },
  'rec-2': { id: 'ref-torque', documentTitle: 'Sổ tay bảo trì máy CNC', section: 'Mục 5.1 · Theo dõi mô-men xoắn', page: '22', excerpt: 'Ghi nhận mô-men xoắn cùng tốc độ quay tại thời điểm kiểm tra. So sánh với dải vận hành được phê duyệt cho thiết bị và đính kèm kết quả đo vào phiếu công việc.', sourceLabel: 'Trích từ sổ tay bảo trì', version: 'Bản mẫu 1.0', keyPoints: ['Ghi nhận mô-men và tốc độ quay cùng thời điểm.', 'Dùng ngưỡng của đúng model máy.', 'Lưu kết quả đo để đối chiếu sau bảo trì.'], recommendationTitle: 'Kiểm tra mô-men xoắn', isSample: true },
  'rec-3': { id: 'ref-post-service', documentTitle: 'Sổ tay bảo trì máy CNC', section: 'Mục 7.3 · Ghi nhận sau bảo trì', page: '31', excerpt: 'Sau khi hoàn tất kiểm tra, ghi lại các thông số vận hành được yêu cầu trong quy trình của nhà máy. Đối chiếu với dải chấp nhận của thiết bị và lưu kết quả vào hồ sơ bảo trì.', sourceLabel: 'Trích từ sổ tay bảo trì', version: 'Bản mẫu 1.0', keyPoints: ['Ghi thông số theo biểu mẫu bảo trì hiện hành.', 'Ghi rõ kết quả đạt hoặc chưa đạt theo giới hạn thiết bị.', 'Lưu nhận xét cùng hồ sơ công việc.'], recommendationTitle: 'Xác nhận thông số sau xử lý', isSample: true },
};
const initialMaintenanceBrief: MaintenanceBriefPayload = { recommendations: maintenanceRecommendations, references: Object.values(referenceExamples) };
const makeMachines = (): Machine[] => {
  const machineNumbers = [
    Array.from({ length: 12 }, (_, i) => i + 1),
    Array.from({ length: 10 }, (_, i) => i + 16),
    Array.from({ length: 14 }, (_, i) => i + 31),
    Array.from({ length: 11 }, (_, i) => i + 46),
  ];
  return areas.flatMap((area, ai) => machineNumbers[ai].map((number, j) => {
    const abnormal = [4, 7, 18, 19, 34, 49].includes(number);
    const off = [12, 25, 43, 44, 55, 56].includes(number);
    const machine: Machine = {
      id: `CNC-${String(number).padStart(2, '0')}`, area,
      status: abnormal ? 'abnormal' : off ? 'off-hours' : 'active',
      riskScore: abnormal ? [87, 64, 82, 76, 68, 72][[4, 7, 18, 19, 34, 49].indexOf(number)] : off ? null : 12,
      prediction: abnormal ? 'Hỏng hóc' : off ? 'Chưa có dự đoán' : 'Bình thường',
      failureType: abnormal ? (number === 4 || number === 7 ? 'TWF' : number === 18 ? 'HDF' : number === 34 ? 'PWF' : 'OSF') : undefined,
      sensor: { airTemperature: 298.8 + (j % 4) * 0.2, processTemperature: 308.9 + (j % 3) * 0.1, rotationalSpeed: 1455 + (j % 5) * 34, torque: 41.3 - (j % 3) * 2.1, toolWear: abnormal ? 208 : 21 + j * 7 },
      modelVersion: 'AI4I-ML v1.0', receivedAt: '14:20',
    };
    return machine;
  }));
};
const initialMachines = makeMachines();
const initialAlerts: Alert[] = [
  { id: 'CB-0004', machineId: 'CNC-04', area: 'Khu A', detectedAt: '14:20', status: 'pending', assignedArea: 'Khu A', riskScore: 87, failureType: 'TWF · Mòn dụng cụ', causeFactors: ['Độ mòn dụng cụ: 208 phút', 'Mô-men xoắn: 41,3 Nm', 'Tốc độ quay: 1455 vòng/phút'] },
  { id: 'CB-0018', machineId: 'CNC-18', area: 'Khu B', detectedAt: '14:18', status: 'new', riskScore: null, failureType: 'Mất kết nối', causeFactors: ['Không nhận dữ liệu cảm biến trong ca làm việc'] },
  { id: 'CB-0019', machineId: 'CNC-19', area: 'Khu B', detectedAt: '14:16', status: 'pending', riskScore: 76, failureType: 'HDF · Tản nhiệt', causeFactors: ['Nhiệt độ khí: 299,4 K', 'Nhiệt độ quy trình: 309,2 K', 'Mô-men xoắn: 28,7 Nm'], assignedArea: 'Khu B' },
  { id: 'CB-0034', machineId: 'CNC-34', area: 'Khu C', detectedAt: '14:12', status: 'new', riskScore: 68, failureType: 'PWF · Công suất', causeFactors: ['Tốc độ quay: 1380 vòng/phút', 'Mô-men xoắn: 48,1 Nm', 'Nhiệt độ quy trình: 309,5 K'] },
  { id: 'CB-0049', machineId: 'CNC-49', area: 'Khu D', detectedAt: '14:08', status: 'pending', riskScore: 72, failureType: 'OSF · Quá ứng suất', causeFactors: ['Độ mòn dụng cụ: 196 phút', 'Mô-men xoắn: 46,2 Nm', 'Tốc độ quay: 1492 vòng/phút'], assignedArea: 'Khu D' },
  { id: 'CB-0007', machineId: 'CNC-07', area: 'Khu A', detectedAt: '14:03', status: 'closed', riskScore: 64, failureType: 'TWF · Mòn dụng cụ', causeFactors: ['Độ mòn dụng cụ: 174 phút', 'Tốc độ quay: 1430 vòng/phút', 'Mô-men xoắn: 34,1 Nm'] },
];
const initialWork: WorkOrder[] = [{
  id: 'CV-0021', alertId: 'CB-0004', machineId: 'CNC-04', area: 'Khu A', title: 'Kiểm tra tình trạng dụng cụ CNC-04', status: 'Chờ tiếp nhận',
  checklist: checklistLabels.map((label, i) => ({ id: `check-${i + 1}`, label, completed: i < 2 })), createdAt: '14:20',
}];

const statusText: Record<MachineStatus, string> = { active: 'Đang hoạt động', abnormal: 'Bất thường', 'off-hours': 'Ngoài giờ làm việc' };
const orderStatusClass = (status: Alert['status'] | WorkOrder['status']) => {
  if (status === 'pending' || status === 'Chờ tiếp nhận' || status === 'escalated') return 'pending';
  if (status === 'closed' || status === 'Đã hoàn tất') return 'success';
  if (status === 'false-alarm' || status === 'Cảnh báo sai') return 'muted';
  if (status === 'acknowledged' || status === 'Đang xử lý') return 'working';
  return 'danger';
};
const statusLabel = (status: Alert['status'] | WorkOrder['status']) => ({ new: 'Chưa tiếp nhận', pending: 'Đang chờ tiếp nhận', acknowledged: 'Đang xử lý', closed: 'Đã đóng', 'false-alarm': 'Cảnh báo sai', escalated: 'Đã chuyển cấp', 'Chờ tiếp nhận': 'Chờ tiếp nhận', 'Đang xử lý': 'Đang xử lý', 'Đã hoàn tất': 'Đã hoàn tất', 'Cảnh báo sai': 'Cảnh báo sai' })[status];

function Brand() {
  return <div className="brand" aria-label="MaintAI"><span className="brand-mark">M</span><span>aintAI</span></div>;
}

function Login({ onLogin }: { onLogin: (role: Role, token?: string) => void }) {
  const [role, setRole] = useState<Role>('supervisor');
  const [stage, setStage] = useState<'credentials' | 'otp'>('credentials');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (role === 'supervisor') {
        if (!username || !password) throw new Error('Nhập tên đăng nhập và mật khẩu để tiếp tục.');
        const session = apiConfigured ? await api.loginSupervisor(username, password) : undefined;
        onLogin(role, session?.accessToken);
      } else if (stage === 'credentials') {
        if (!/^\+?[0-9 ]{9,15}$/.test(phone.trim())) throw new Error('Nhập số điện thoại hợp lệ.');
        if (apiConfigured) await api.requestTechnicianOtp(phone.trim());
        setNotice(apiConfigured ? 'Mã xác thực đã được gửi.' : 'Chế độ xem thử: dùng mã 123456 để tiếp tục.');
        setStage('otp');
      } else {
        if (code !== '123456' && !apiConfigured) throw new Error('Mã xác thực chưa đúng. Vui lòng thử lại.');
        const session = apiConfigured ? await api.verifyTechnicianOtp(phone.trim(), code) : undefined;
        onLogin(role, session?.accessToken);
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể đăng nhập. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  };
  return <main className="auth-shell"><section className="auth-card"><Brand /><span className="auth-tagline">Hỗ trợ bảo trì thiết bị</span><div className="auth-copy"><h1>Đăng nhập</h1><p>Chọn vai trò để mở đúng không gian làm việc của bạn.</p></div>
    <div className="role-switch" aria-label="Chọn vai trò">
      <button className={role === 'supervisor' ? 'selected' : ''} onClick={() => { setRole('supervisor'); setStage('credentials'); setError(''); }}><UserCog size={17} />Trưởng ca</button>
      <button className={role === 'technician' ? 'selected' : ''} onClick={() => { setRole('technician'); setStage('credentials'); setError(''); }}><Wrench size={17} />Kỹ thuật viên</button>
    </div>
    <form className="form-stack" onSubmit={submit}>
      {role === 'supervisor' ? <><label>Tên đăng nhập<input autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="Nhập tên đăng nhập" /></label><label>Mật khẩu<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Nhập mật khẩu" /></label></> : stage === 'credentials' ? <label>Số điện thoại<input type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="Nhập số điện thoại" /></label> : <><p className="hint">Nhập mã 6 chữ số gửi đến số điện thoại của bạn.</p><label>Mã xác thực<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" /></label></>}
      {error && <p className="form-error" role="alert">{error}</p>}{notice && stage === 'otp' && <p className="form-note" role="status">{notice}</p>}
      <button className="button primary full" disabled={busy}>{busy ? 'Đang xử lý…' : role === 'supervisor' ? 'Đăng nhập' : stage === 'credentials' ? 'Nhận mã OTP' : 'Xác nhận và đăng nhập'}</button>
      {role === 'technician' && stage === 'otp' && <button type="button" className="button quiet full" onClick={() => { setStage('credentials'); setCode(''); setNotice(''); }}>Đổi số điện thoại</button>}
    </form><p className="auth-foot">Truy cập được bảo vệ theo vai trò.</p></section></main>;
}

function App() {
  const navigate = useNavigate();
  const [role, setRole] = useState<Role | null>(null);
  const [page, setPage] = useState('overview');
  const [machines, setMachines] = useState(initialMachines);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [orders, setOrders] = useState(initialWork);
  const [machine, setMachine] = useState<Machine | null>(null);
  const [expandedMonitorId, setExpandedMonitorId] = useState<string | null>(null);
  const [alertId, setAlertId] = useState('CB-0004');
  const [orderId, setOrderId] = useState('CV-0021');
  const [filterArea, setFilterArea] = useState('Tất cả khu');
  const [alertFilter, setAlertFilter] = useState('Tất cả');
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<'checklist' | 'brief'>('checklist');
  const [dialog, setDialog] = useState<'assign' | 'escalate' | 'false' | 'finish' | null>(null);
  const [areaToAssign, setAreaToAssign] = useState('Khu A');
  const [assigning, setAssigning] = useState(false);
  const [checked, setChecked] = useState<string[]>(['check-1', 'check-2']);
  const [additionalInstructions, setAdditionalInstructions] = useState('');
  const [result, setResult] = useState('');
  const [falseReason, setFalseReason] = useState('');
  const [escalateNote, setEscalateNote] = useState('');
  const [toast, setToast] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [referenceDocument, setReferenceDocument] = useState<MaintenanceReference | null>(null);
  const [apiError, setApiError] = useState('');
  const [maintenanceBrief, setMaintenanceBrief] = useState<MaintenanceBriefPayload>(initialMaintenanceBrief);
  const [briefLoading, setBriefLoading] = useState(false);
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
        if (!cancelled) setApiError(error instanceof Error ? error.message : 'Không tải được dữ liệu vận hành.');
      });
    return () => { cancelled = true; };
  }, [role]);

  const currentAlert = alerts.find(a => a.id === alertId) ?? alerts[0];
  const currentOrder = orders.find(o => o.id === orderId) ?? orders[0];
  useEffect(() => {
    if (!apiConfigured || role !== 'technician' || page !== 'task-detail' || detailTab !== 'brief' || !currentOrder) return;
    let cancelled = false;
    setBriefLoading(true);
    setBriefError('');
    setMaintenanceBrief({ recommendations: [], references: [] });
    api.getMaintenanceBrief(currentOrder.id)
      .then(data => { if (!cancelled) setMaintenanceBrief(data); })
      .catch((error: unknown) => { if (!cancelled) setBriefError(error instanceof Error ? error.message : 'Không tải được hướng dẫn bảo trì.'); })
      .finally(() => { if (!cancelled) setBriefLoading(false); });
    return () => { cancelled = true; };
  }, [role, page, detailTab, currentOrder?.id]);
  const currentAssignment = currentAlert ? orders.find(o => o.alertId === currentAlert.id) : undefined;
  const assignmentLocked = Boolean(currentAssignment) || Boolean(currentAlert && currentAlert.status !== 'new');
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 3200); };
  const login = (r: Role, token?: string) => { setAccessToken(token ?? null); setRole(r); setFilterArea(r === 'technician' ? 'Khu A' : 'Tất cả khu'); setPage(r === 'supervisor' ? 'overview' : 'tasks'); navigate(r === 'supervisor' ? '/truong-ca/tong-quan' : '/ky-thuat-vien/cong-viec'); };
  const logout = () => { setAccessToken(null); setRole(null); setMachine(null); setPage('overview'); navigate('/'); };
  const go = (next: string, path?: string) => { setPage(next); setMobileNav(false); if (path) navigate(path); };
  const openAlert = (id: string) => { const assignment=orders.find(o=>o.alertId===id); setAlertId(id); setAreaToAssign(assignment?.area ?? alerts.find(a=>a.id===id)?.area ?? 'Khu A'); setAdditionalInstructions(assignment?.additionalInstructions ?? ''); setChecked(assignment ? assignment.checklist.map(c=>c.id) : checklistLabels.map((_,i)=>`check-${i+1}`)); go('alert-detail', `/truong-ca/canh-bao/${id}`); };
  const filteredMachines = useMemo(() => machines.filter(m => (filterArea === 'Tất cả khu' || m.area === filterArea) && (!search || `${m.id} ${m.area}`.toLowerCase().includes(search.toLowerCase()))), [machines, filterArea, search]);
  const filteredAlerts = useMemo(() => alerts.filter(a => (filterArea === 'Tất cả khu' || a.area === filterArea) && (!search || `${a.id} ${a.machineId} ${a.area}`.toLowerCase().includes(search.toLowerCase())) && (alertFilter === 'Tất cả' || (alertFilter === 'Đang chờ tiếp nhận' ? a.status === 'pending' || a.status === 'escalated' : alertFilter === 'Đã đóng' ? a.status === 'closed' : a.status === 'false-alarm'))), [alerts, filterArea, search, alertFilter]);

  const setAlertStatus = (id: string, status: Alert['status'], assignedArea?: string) => setAlerts(prev => prev.map(a => a.id === id ? { ...a, status, assignedArea: assignedArea ?? a.assignedArea } : a));
  const assignWork = async () => {
    if (!currentAlert || assignmentLocked || assigning) return;
    if (checked.length === 0) { notify('Chọn ít nhất một mục trong checklist trước khi giao việc.'); return; }
    setAssigning(true);
    let createdOrder: WorkOrder;
    try {
      if (apiConfigured) {
        const response = await api.assignArea(currentAlert.id, areaToAssign, `Kiểm tra và xử lý ${currentAlert.machineId}`, checked, additionalInstructions.trim());
        createdOrder = { ...response, additionalInstructions: response.additionalInstructions ?? additionalInstructions.trim() };
      } else {
        createdOrder = { id: `CV-${String(orders.length + 22).padStart(4, '0')}`, alertId: currentAlert.id, machineId: currentAlert.machineId, area: areaToAssign, title: `Kiểm tra và xử lý ${currentAlert.machineId}`, status: 'Chờ tiếp nhận', checklist: checklistLabels.flatMap((label, i) => checked.includes(`check-${i + 1}`) ? [{ id: `check-${i + 1}`, label, completed: false }] : []), additionalInstructions: additionalInstructions.trim(), createdAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) };
      }
    } catch (e) { notify(e instanceof Error ? e.message : 'Không thể giao việc.'); setAssigning(false); return; }
    setOrders(prev => [createdOrder, ...prev]);
    setAlertStatus(currentAlert.id, 'pending', areaToAssign); setDialog(null); setAssigning(false); setAdditionalInstructions(createdOrder.additionalInstructions ?? additionalInstructions.trim()); notify(`Đã giao việc ${createdOrder.id} cho ${areaToAssign}.`);
  };
  const acknowledge = async () => {
    let updated: WorkOrder;
    try { updated = apiConfigured ? await api.acknowledgeWork(currentOrder.id) : { ...currentOrder, status: 'Đang xử lý' }; } catch (e) { notify(e instanceof Error ? e.message : 'Không thể tiếp nhận việc.'); return; }
    setOrders(prev => prev.map(o => o.id === currentOrder.id ? updated : o)); setAlertStatus(currentOrder.alertId, 'acknowledged'); notify('Đã tiếp nhận công việc.');
  };
  const complete = async () => {
    if (!result.trim()) { notify('Nhập kết quả kiểm tra trước khi hoàn tất.'); return; }
    if (currentOrder.checklist.some(c => !checked.includes(c.id))) { notify('Hoàn tất các mục kiểm tra được giao trước.'); return; }
    let updated: WorkOrder;
    try { updated = apiConfigured ? await api.completeWork(currentOrder.id, { result, completedChecklist: checked }) : { ...currentOrder, status: 'Đã hoàn tất', result }; } catch (e) { notify(e instanceof Error ? e.message : 'Không thể lưu kết quả.'); return; }
    setOrders(prev => prev.map(o => o.id === currentOrder.id ? updated : o)); setAlertStatus(currentOrder.alertId, 'closed'); setDialog(null); setPage('history'); notify('Đã lưu kết quả và đóng cảnh báo.');
  };
  const markFalse = async () => {
    if (!falseReason.trim()) { notify('Nhập lý do đánh dấu cảnh báo sai.'); return; }
    try { if (apiConfigured) await api.markFalseAlert(currentOrder.id, falseReason); } catch (e) { notify(e instanceof Error ? e.message : 'Không thể cập nhật cảnh báo.'); return; }
    setOrders(prev => prev.map(o => o.id === currentOrder.id ? { ...o, status: 'Cảnh báo sai', result: falseReason } : o)); setAlertStatus(currentOrder.alertId, 'false-alarm'); setDialog(null); setPage('history'); notify('Đã ghi nhận cảnh báo sai.');
  };
  const escalate = async () => {
    try { if (apiConfigured) await api.escalateAlert(currentAlert.id, escalateNote); }
    catch (e) { notify(e instanceof Error ? e.message : 'Không thể chuyển cấp cảnh báo.'); return; }
    setAlertStatus(currentAlert.id, 'escalated'); setDialog(null); setEscalateNote(''); notify('Đã chuyển cấp. Cảnh báo đang chờ tiếp nhận.');
  };
  const submitRecommendationFeedback = async () => {
    const items = maintenanceRecommendations.map(({ id }) => ({
      recommendationId: id,
      decision: feedback[id] === 'yes' ? 'accepted' as const : feedback[id] === 'no' ? 'rejected' as const : null,
      note: feedback[`${id}-note`]?.trim() ?? '',
    })).filter(item => item.decision !== null || item.note.length > 0);
    if (items.length === 0) { notify('Hãy chọn mức độ phù hợp hoặc ghi chú cho ít nhất một khuyến nghị.'); return; }
    setSavingFeedback(true);
    try {
      if (apiConfigured) await api.sendRecommendationFeedback(currentOrder.id, items);
      setFeedbackSubmitted(true);
      notify('Đã ghi nhận phản hồi về hướng dẫn bảo trì.');
    } catch (e) { notify(e instanceof Error ? e.message : 'Không thể gửi phản hồi.'); }
    finally { setSavingFeedback(false); }
  };

  if (!role) return <Login onLogin={login} />;

  const supervisorNav = [
    { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
    { id: 'alerts', label: 'Cảnh báo', icon: AlertTriangle },
    { id: 'history', label: 'Lịch sử cảnh báo', icon: FileClock },
  ];
  const technicianNav = [
    { id: 'tasks', label: 'Danh sách việc', icon: ClipboardList },
    { id: 'monitor', label: 'Giám sát thiết bị', icon: Activity },
    { id: 'history', label: 'Lịch sử xử lý', icon: Clock3 },
  ];
  const navItems = role === 'supervisor' ? supervisorNav : technicianNav;
  const activeNav = page === 'alert-detail' || page === 'guide' || page === 'checklist' ? 'alerts' : page === 'task-detail' ? 'tasks' : page;

  const machineDrawer = machine && <div className="scrim" role="presentation" onMouseDown={e => e.target === e.currentTarget && setMachine(null)}><aside className="drawer" aria-label={`Thông tin máy ${machine.id}`}><div className="drawer-head"><div><span className="eyebrow">{machine.area}</span><h2>{machine.id}</h2></div><button className="icon-button" aria-label="Đóng thông tin máy" onClick={() => setMachine(null)}><X size={20} /></button></div><StatusPill status={machine.status} text={statusText[machine.status]} />
    <div className="prediction-block"><span>Kết quả dự đoán</span><strong className={machine.prediction === 'Hỏng hóc' ? 'danger-text' : ''}>{machine.prediction}</strong><p>Điểm rủi ro <b>{machine.riskScore === null ? '—' : `${machine.riskScore}%`}</b></p>{machine.failureType && <p>Gợi ý loại hỏng: {machine.failureType}</p>}</div>
    <h3>Thông số cảm biến</h3><div className="sensor-grid">{[['Nhiệt độ khí', `${machine.sensor.airTemperature.toFixed(1)} K`], ['Nhiệt độ quy trình', `${machine.sensor.processTemperature.toFixed(1)} K`], ['Tốc độ quay', `${machine.sensor.rotationalSpeed} vòng/phút`], ['Mô-men xoắn', `${machine.sensor.torque.toFixed(1)} Nm`], ['Độ mòn dụng cụ', `${machine.sensor.toolWear} phút`]].map(([k,v]) => <div className="sensor" key={k}><span>{k}</span><b>{v}</b></div>)}</div><p className="subtle">Nguồn dự đoán · {machine.modelVersion}</p>{machine.status === 'abnormal' && role === 'supervisor' && <button className="button primary full" onClick={() => { const a=alerts.find(x=>x.machineId===machine.id); if(a){setMachine(null);openAlert(a.id);} }}>Mở cảnh báo <ArrowRight size={16}/></button>}</aside></div>;

  const overview = <><div className="page-heading"><div><span className="eyebrow">VẬN HÀNH NHÀ MÁY</span><h1>Tổng quan nhà máy</h1><p>Sơ đồ thiết bị và cảnh báo vận hành.</p></div><label className="select-wrap"><MapPin size={16}/><select aria-label="Lọc theo khu" value={filterArea} onChange={e=>setFilterArea(e.target.value)}><option>Tất cả khu</option>{areas.map(a=><option key={a}>{a}</option>)}</select><ChevronDown size={15}/></label></div>
    <div className="overview-layout"><section className="map-panel panel"><div className="panel-title"><div><h2>Sơ đồ thiết bị</h2><p>{filterArea === 'Tất cả khu' ? 'Toàn bộ 4 khu sản xuất' : `Thiết bị thuộc ${filterArea}`}</p></div><div className="legend"><span><i className="dot active"/>Đang hoạt động</span><span><i className="dot abnormal"/>Bất thường</span><span><i className="dot off"/>Ngoài giờ làm việc</span></div></div>
      <div className="stat-strip"><div><span>Tổng số máy</span><b>{filteredMachines.length}</b></div><div><span>Đang hoạt động</span><b>{filteredMachines.filter(m=>m.status==='active').length}</b></div><div><span>Bất thường</span><b className="danger-text">{filteredMachines.filter(m=>m.status==='abnormal').length}</b></div><div><span>Ngoài giờ</span><b className="subtle">{filteredMachines.filter(m=>m.status==='off-hours').length}</b></div></div>
      <div className={`zone-grid ${filterArea!=='Tất cả khu'?'single':''}`}>{areas.filter(a=>filterArea==='Tất cả khu'||a===filterArea).map(area=><div className="zone" key={area}><div className="zone-title"><h3>{area}</h3><span>{machines.filter(m=>m.area===area).length} máy</span></div><div className="machine-grid">{filteredMachines.filter(m=>m.area===area).map(m=><button key={m.id} className="machine-tile" onClick={()=>setMachine(m)} aria-label={`${m.id}, ${m.area}, ${statusText[m.status]}`}><i className={`dot ${m.status}`}/><span>{m.id}</span></button>)}</div></div>)}</div>
    </section><aside className="recent-panel panel"><div className="panel-title"><div><h2>Cảnh báo cần chú ý</h2><p>Mới nhất trước</p></div><Bell size={19}/></div><div className="recent-list">{alerts.filter(a=>filterArea==='Tất cả khu'||a.area===filterArea).slice(0,6).map(a=><button className="recent-alert" key={a.id} onClick={()=>openAlert(a.id)}><div className="recent-top"><b>{a.machineId}</b><span>{a.area}</span><time>{a.detectedAt}</time></div><div className="recent-bottom"><strong className={a.failureType==='Mất kết nối'?'danger-text':''}>{a.failureType==='Mất kết nối'?'Mất kết nối':'Hỏng hóc'}</strong><span>Rủi ro {a.riskScore===null?'—':`${a.riskScore}%`}</span>{a.status==='pending'&&<em>Chờ tiếp nhận</em>}</div></button>)}</div><button className="button quiet full" onClick={()=>go('alerts','/truong-ca/canh-bao')}>Xem danh sách cảnh báo <ArrowRight size={16}/></button></aside></div></>;

  const alertsPage = <><PageTitle title="Cảnh báo" description="Theo dõi và xử lý sự cố theo thời gian." tools={<><label className="search-field"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm mã máy hoặc cảnh báo" /></label><AreaSelect value={filterArea} onChange={setFilterArea}/></>} />
    <div className="filter-row">{['Tất cả','Đang chờ tiếp nhận','Đã đóng','Cảnh báo sai'].map(x=><button key={x} className={`chip ${alertFilter===x?'selected':''}`} onClick={()=>setAlertFilter(x)}>{x}<span>{x==='Tất cả'?alerts.length:alerts.filter(a=>x==='Đang chờ tiếp nhận'?['pending','escalated'].includes(a.status):x==='Đã đóng'?a.status==='closed':a.status==='false-alarm').length}</span></button>)}</div>
    <section className="table-panel panel"><div className="table-scroll"><table><thead><tr><th>Cảnh báo</th><th>Thiết bị</th><th>Khu</th><th>Dự đoán</th><th>Điểm rủi ro</th><th>Phát hiện</th><th>Trạng thái</th><th></th></tr></thead><tbody>{filteredAlerts.map(a=><tr key={a.id} className={a.status==='pending'?'row-pending':''}><td><b>{a.id}</b></td><td>{a.machineId}</td><td>{a.area}</td><td className={a.failureType==='Mất kết nối'?'danger-text':''}>{a.failureType==='Mất kết nối'?'Mất kết nối':'Hỏng hóc'}</td><td>{a.riskScore===null?'—':`${a.riskScore}%`}</td><td>{a.detectedAt}</td><td><StatusPill status={a.status} text={statusLabel(a.status)}/></td><td><button className="text-button" onClick={()=>openAlert(a.id)}>Xem chi tiết <ChevronRight size={15}/></button></td></tr>)}</tbody></table></div>{filteredAlerts.length===0&&<Empty icon={<ShieldAlert/>} title="Không có cảnh báo phù hợp" body="Thử đổi bộ lọc hoặc từ khóa tìm kiếm."/>}</section></>;

  const alertDetail = <><button className="back-link" onClick={()=>go('alerts','/truong-ca/canh-bao')}><ArrowLeft size={16}/>Quay lại cảnh báo</button><PageTitle title={`Chi tiết cảnh báo · ${currentAlert.machineId}`} description={`${currentAlert.id} · ${currentAlert.area} · Phát hiện ${currentAlert.detectedAt}`} />
    <div className="detail-layout"><section className="panel detail-main"><div className="detail-status"><div><span className="eyebrow">DỰ ĐOÁN MÔ HÌNH</span><h2 className="danger-text">{currentAlert.failureType==='Mất kết nối'?'Mất kết nối':'Hỏng hóc'}</h2></div><StatusPill status={currentAlert.status} text={statusLabel(currentAlert.status)}/></div><div className="risk-score"><span>Điểm rủi ro</span><strong>{currentAlert.riskScore===null?'—':`${currentAlert.riskScore}%`}</strong></div>{currentAlert.failureType&&currentAlert.failureType!=='Mất kết nối'&&<p className="subtle">Gợi ý loại hỏng: {currentAlert.failureType}</p>}<h3>Yếu tố ảnh hưởng</h3><ul className="factor-list">{currentAlert.causeFactors.map(f=><li key={f}>{f}</li>)}</ul><div className="trace-box"><span>Trạng thái dữ liệu</span><b>Dữ liệu đầu vào hợp lệ</b><span>Mô hình</span><b>AI4I-ML v1.0</b><span>Chính sách cảnh báo</span><b>Ngưỡng rủi ro đang áp dụng</b></div></section>
      <aside className="panel action-panel"><h2>Xử lý cảnh báo</h2>{assignmentLocked&&<div className="assignment-lock-note"><CheckCircle2 size={19}/><div><strong>{currentAssignment?'Việc đã được giao':'Cảnh báo đã được xử lý'}</strong><span>{currentAssignment?`${currentAssignment.id} · ${currentAssignment.area}`:`${currentAlert.assignedArea??currentAlert.area} · ${statusLabel(currentAlert.status)}`}</span></div></div>}<button className={`button ${assignmentLocked?'quiet':'primary'} full`} onClick={()=>{setAreaToAssign(currentAssignment?.area??currentAlert.assignedArea??currentAlert.area);setAdditionalInstructions(currentAssignment?.additionalInstructions??'');setChecked(currentAssignment?currentAssignment.checklist.map(c=>c.id):checklistLabels.map((_,i)=>`check-${i+1}`));go('checklist','/truong-ca/canh-bao/checklist');}}>{currentAssignment?'Xem checklist đã giao':assignmentLocked?'Xem trạng thái cảnh báo':'Xem checklist gợi ý'} <ArrowRight size={16}/></button>{!assignmentLocked&&<button className="button danger-outline full" onClick={()=>setDialog('escalate')}>Chuyển cấp cảnh báo</button>}</aside></div></>;

  const checklistPage = <><button className="back-link" onClick={()=>go('alert-detail',`/truong-ca/canh-bao/${currentAlert.id}`)}><ArrowLeft size={16}/>Chi tiết cảnh báo</button><PageTitle title={currentAssignment?'Checklist đã giao':'Checklist gợi ý'} description={`${currentAlert.machineId} · ${currentAlert.area} · ${assignmentLocked?'Xem lại nội dung checklist đã chốt.':'Rà soát các hạng mục trước khi giao việc.'}`} />{assignmentLocked&&<div className="assignment-lock-banner" role="status"><CheckCircle2 size={20}/><div>{currentAssignment?<><strong>Checklist đã được giao</strong><span>Công việc {currentAssignment.id} đã giao cho {currentAssignment.area}.</span></>:<span>Cảnh báo đang ở trạng thái {statusLabel(currentAlert.status)}.</span>}</div></div>}<div className="two-column"><section className="panel pad"><h2>Checklist kiểm tra</h2><p className="subtle">{assignmentLocked?'Các hạng mục đã chốt cho công việc này.':'Chọn các hạng mục muốn giao cho khu phụ trách.'}</p><div className="check-list">{checklistLabels.map((label,i)=>{const id=`check-${i+1}`;return <label className={`check-row ${assignmentLocked?'disabled':''}`} key={id}><input type="checkbox" checked={checked.includes(id)} disabled={assignmentLocked} onChange={e=>setChecked(prev=>e.target.checked?[...prev,id]:prev.filter(x=>x!==id))}/><span className="custom-check"><Check size={14}/></span><span>{label}</span></label>;})}</div><label className="form-label">Yêu cầu bổ sung<textarea disabled={assignmentLocked} value={additionalInstructions} onChange={e=>setAdditionalInstructions(e.target.value)} placeholder="Ghi yêu cầu riêng cho khu nếu checklist gợi ý cần điều chỉnh…" /></label></section><aside className="panel pad"><h2>Nguồn tham khảo</h2><p className="subtle">Sổ tay máy CNC · Mục 4.2 · Kiểm tra dụng cụ</p><p>Đối chiếu độ mòn dụng cụ và dấu hiệu bất thường. Xác nhận thông số trước khi thay thế.</p><button className="button quiet full" onClick={()=>setReferenceDocument(referenceExamples['rec-1'])}>Mở đoạn trích tài liệu</button><div className="form-stack gap-top"><label>Khu xử lý<select disabled={assignmentLocked} value={areaToAssign} onChange={e=>setAreaToAssign(e.target.value)}>{areas.map(a=><option key={a}>{a}</option>)}</select></label>{currentAssignment&&<button className="button quiet full" disabled><CheckCircle2 size={16}/>Đã giao {currentAssignment.id} cho {currentAssignment.area}</button>}{!assignmentLocked&&<button className="button primary full" disabled={checked.length===0} onClick={()=>setDialog('assign')}>Xác nhận checklist</button>}</div></aside></div></>;

  const historyPage = <><PageTitle title={role==='supervisor'?'Lịch sử cảnh báo':'Lịch sử xử lý'} description={role==='supervisor'?'Tra cứu kết quả và lịch sử xử lý cảnh báo.':'Các công việc đã hoàn tất trong khu.'} tools={<label className="search-field"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm mã máy hoặc mã công việc" /></label>}/>{role==='supervisor'?<div className="filter-row">{['Tất cả','Đã đóng','Cảnh báo sai','Đã chuyển cấp'].map(x=><button key={x} className={`chip ${alertFilter===x?'selected':''}`} onClick={()=>setAlertFilter(x)}>{x}</button>)}</div>:null}<section className="panel table-panel"><div className="table-scroll"><table><thead><tr>{role==='supervisor'?<><th>Cảnh báo</th><th>Thiết bị</th><th>Khu</th><th>Phát hiện</th><th>Trạng thái</th><th>Ghi nhận</th></>:<><th>Công việc</th><th>Thiết bị</th><th>Trạng thái</th><th>Kết quả</th></>}</tr></thead><tbody>{role==='supervisor'?filteredAlerts.filter(a=>a.status!=='new'&&(!search||`${a.id} ${a.machineId}`.toLowerCase().includes(search.toLowerCase()))).map(a=><tr key={a.id} className={a.status==='pending'?'row-pending':''}><td><b>{a.id}</b></td><td>{a.machineId}</td><td>{a.area}</td><td>{a.detectedAt}</td><td><StatusPill status={a.status} text={statusLabel(a.status)}/></td><td>{a.status==='closed'?'Đã ghi nhận kết quả':a.assignedArea?`Đã giao ${a.assignedArea}`:'Đã cập nhật'}</td></tr>):orders.filter(o=>['Đã hoàn tất','Cảnh báo sai'].includes(o.status)&&(!search||`${o.id} ${o.machineId}`.toLowerCase().includes(search.toLowerCase()))).map(o=><tr key={o.id}><td>{o.id}</td><td>{o.machineId}</td><td><StatusPill status={o.status} text={o.status}/></td><td>{o.result||'Đã lưu kết quả kiểm tra.'}</td></tr>)}</tbody></table></div></section></>;

  const taskList = <><PageTitle title="Danh sách việc" description="Công việc được giao cho khu bạn đang phụ trách." tools={<AreaSelect value={filterArea==='Tất cả khu'?'Khu A':filterArea} onChange={setFilterArea}/>} /><div className="task-summary"><div className="summary-box"><span>Chờ tiếp nhận</span><b>{orders.filter(o=>o.status==='Chờ tiếp nhận').length}</b></div><div className="summary-box"><span>Đang xử lý</span><b>{orders.filter(o=>o.status==='Đang xử lý').length}</b></div><div className="summary-box"><span>Đã hoàn tất</span><b>{orders.filter(o=>o.status==='Đã hoàn tất').length}</b></div></div><section className="task-list">{orders.filter(o=>o.area===filterArea||filterArea==='Tất cả khu').map(o=><button className="task-card panel" key={o.id} onClick={()=>{setOrderId(o.id);setChecked(o.checklist.filter(c=>c.completed).map(c=>c.id));setResult(o.result||'');go('task-detail',`/ky-thuat-vien/cong-viec/${o.id}`);}}><span className="task-icon"><ClipboardCheck size={20}/></span><div className="task-card-content"><div className="task-top"><span>{o.id} · {o.area}</span><StatusPill status={o.status} text={statusLabel(o.status)}/></div><h2>{o.title}</h2><p>{o.checklist.length} mục kiểm tra · Giao lúc {o.createdAt}</p></div><ChevronRight size={20}/></button>)}</section></>;

  const taskDetail = <><button className="back-link" onClick={()=>go('tasks','/ky-thuat-vien/cong-viec')}><ArrowLeft size={16}/>Danh sách việc</button><PageTitle title={currentOrder.title} description={<><button className="machine-link" onClick={()=>setMachine(machines.find(m=>m.id===currentOrder.machineId)??null)}>{currentOrder.machineId}<ChevronRight size={13}/></button><span> · {currentOrder.area} · {currentOrder.id}</span></>} /><div className="task-tabs"><button className={detailTab==='checklist'?'active':''} onClick={()=>setDetailTab('checklist')}><ClipboardCheck size={17}/>Checklist</button><button className={detailTab==='brief'?'active':''} onClick={()=>setDetailTab('brief')}><BookOpen size={17}/>Hướng dẫn bảo trì</button></div><div className={`detail-layout ${currentOrder.status==='Chờ tiếp nhận'?'awaiting-acceptance':''}`}><section className="panel pad">{detailTab==='checklist'?<><div className="panel-title"><div><h2>Checklist kiểm tra</h2><p>Tích các mục sau khi kiểm tra thực tế.</p></div><StatusPill status={currentOrder.status} text={statusLabel(currentOrder.status)}/></div><div className="check-list">{currentOrder.additionalInstructions?.trim()&&<label className="check-row technician-extra-check"><input type="checkbox" checked={checked.includes('additional-instruction')} disabled={currentOrder.status!=='Đang xử lý'} onChange={e=>setChecked(prev=>e.target.checked?[...prev,'additional-instruction']:prev.filter(x=>x!=='additional-instruction'))}/><span className="custom-check"><Check size={14}/></span><span>{currentOrder.additionalInstructions}</span></label>}{currentOrder.checklist.map(item=><label className={`check-row ${currentOrder.status!=='Đang xử lý'?'disabled':''}`} key={item.id}><input type="checkbox" checked={checked.includes(item.id)} disabled={currentOrder.status!=='Đang xử lý'} onChange={e=>setChecked(prev=>e.target.checked?[...prev,item.id]:prev.filter(x=>x!==item.id))}/><span className="custom-check"><Check size={14}/></span><span>{item.label}</span></label>)}</div><label className="form-label gap-top">Kết quả kiểm tra thực tế<textarea value={result} disabled={currentOrder.status!=='Đang xử lý'} onChange={e=>setResult(e.target.value)} placeholder="Ghi nhận tình trạng thực tế và thao tác đã thực hiện…" /></label>{currentOrder.status==='Đang xử lý'&&<div className="checklist-actions"><button className="button primary" onClick={()=>setDialog('finish')}>Hoàn tất kiểm tra</button><button className="button quiet" onClick={()=>setDialog('false')}>Đánh dấu cảnh báo sai</button></div>}</>:<MaintenanceBrief recommendations={maintenanceBrief.recommendations} references={maintenanceBrief.references} loading={briefLoading} error={briefError} feedback={feedback} setFeedback={setFeedback} onSource={referenceId=>{const reference=maintenanceBrief.references.find(item=>item.id===referenceId) ?? Object.values(referenceExamples).find(item=>item.id===referenceId);if(reference)setReferenceDocument(reference);}} onSubmit={submitRecommendationFeedback} submitting={savingFeedback} submitted={feedbackSubmitted} />}</section><aside className="panel pad info-panel"><div className="info-panel-heading"><h2>Thông tin công việc</h2><StatusPill status={currentOrder.status} text={statusLabel(currentOrder.status)}/></div><div className="accept-area-row"><p><b>{currentOrder.machineId}</b></p>{currentOrder.status==='Chờ tiếp nhận'?<button className="button primary" onClick={acknowledge}>Tiếp nhận</button>:<button className="button quiet acceptance-complete" disabled>Đã tiếp nhận</button>}</div><div className="request-note"><strong>Yêu cầu bổ sung từ trưởng ca</strong><p>{currentOrder.additionalInstructions?.trim() || 'Không có yêu cầu bổ sung cho công việc này.'}</p></div><div className="predict-summary"><strong>Dự đoán: Hỏng hóc</strong><b>Điểm rủi ro: 87%</b><span>Gợi ý loại hỏng: TWF · Mòn dụng cụ</span></div></aside></div></>;

  const monitorPage = <><PageTitle title="Giám sát thiết bị" description="Tình trạng các máy trong khu được giao." tools={<AreaSelect value={filterArea==='Tất cả khu'?'Khu A':filterArea} onChange={setFilterArea}/>} /><section className="monitor-list panel"><div className="table-scroll"><table><thead><tr><th>Thiết bị</th><th>Tình trạng</th><th>Dự đoán</th><th>Điểm rủi ro</th><th></th></tr></thead><tbody>{machines.filter(m=>filterArea==='Tất cả khu'||m.area===filterArea).map(m=><><tr key={m.id} className="monitor-machine-row" onClick={()=>{if(window.matchMedia('(max-width: 1100px)').matches)setExpandedMonitorId(expandedMonitorId===m.id?null:m.id);}} aria-expanded={expandedMonitorId===m.id}><td><b>{m.id}</b></td><td><StatusPill status={m.status} text={statusText[m.status]}/></td><td>{m.prediction}</td><td>{m.riskScore===null?'—':`${m.riskScore}%`}</td><td><button className="text-button monitor-detail-button" onClick={e=>{e.stopPropagation();setMachine(m)}}>Chi tiết</button></td></tr>{expandedMonitorId===m.id&&<tr className="monitor-expanded-row"><td colSpan={5}><div className="monitor-expanded-content"><div><span>Tốc độ quay</span><b>{m.sensor.rotationalSpeed} vòng/phút</b></div><div><span>Mô-men xoắn</span><b>{m.sensor.torque.toFixed(1)} Nm</b></div><button className="button quiet" onClick={()=>setMachine(m)}>Xem thông số đầy đủ</button></div></td></tr>}</>)}</tbody></table></div></section></>;

  return <div className={`app-shell ${role==='technician'?'technician-shell':'supervisor-shell'}`}><aside className={`sidebar ${mobileNav?'open':''}`}><div className="sidebar-brand"><Brand/><span>Hỗ trợ bảo trì thiết bị</span></div><div className="nav-caption">{role==='supervisor'?'Bảng điều khiển':'Bảng công việc'}</div><nav aria-label="Điều hướng chính">{navItems.map(item=>{const Icon=item.icon;return <button key={item.id} className={`nav-item ${activeNav===item.id?'active':''}`} onClick={()=>go(item.id,role==='supervisor'?`/truong-ca/${item.id==='overview'?'tong-quan':item.id==='alerts'?'canh-bao':'lich-su'}`:`/ky-thuat-vien/${item.id==='tasks'?'cong-viec':item.id==='monitor'?'giam-sat':'lich-su'}`)}><Icon size={18}/><span>{item.label}</span></button>;})}</nav><div className="sidebar-spacer"/><div className="shift-card"><b>Ca 2 · 14:00–22:00</b><span>{role==='supervisor'?'Toàn nhà máy':'Khu A'}</span></div><button className="logout-button" onClick={logout}><LogOut size={16}/>Đăng xuất</button></aside>
    {mobileNav&&<button className="mobile-scrim" aria-label="Đóng menu" onClick={()=>setMobileNav(false)}/>}
    <div className="workspace"><header className="topbar"><button className="icon-button mobile-menu" aria-label="Mở điều hướng" onClick={()=>setMobileNav(true)}><Menu size={21}/></button><div className="topbar-spacer"/><span className="user-avatar">{role==='supervisor'?'TC':'KS'}</span><div className="user-meta"><b>{role==='supervisor'?'Trưởng ca':'Kỹ thuật viên'}</b><span>Đang trực ca 2</span></div></header>
      <main className="page-content">{apiError&&<div className="api-error" role="alert"><strong>Không thể tải dữ liệu từ máy chủ.</strong><span>{apiError}</span></div>}{page==='overview'?overview:page==='alerts'?alertsPage:page==='alert-detail'?alertDetail:page==='checklist'?checklistPage:page==='history'?historyPage:page==='tasks'?taskList:page==='task-detail'?taskDetail:page==='monitor'?monitorPage:overview}</main></div>
    {machineDrawer}
    {dialog&&<Dialog onClose={()=>setDialog(null)} title={dialog==='assign'?`Xác nhận giao việc · ${areaToAssign}`:dialog==='escalate'?'Chuyển cấp cảnh báo':dialog==='false'?'Đánh dấu cảnh báo sai':'Hoàn tất kiểm tra'}>
      {dialog==='assign'?<div className="form-stack"><p>Giao checklist đã xác nhận của <b>{currentAlert.machineId}</b> đến <b>{areaToAssign}</b>.</p><div className="selected-checks">{checklistLabels.map((label,i)=><span key={label}>{checked.includes(`check-${i+1}`)?<CheckCircle2 size={16}/>:<span className="empty-check"/>}{label}</span>)}</div><div className="request-note"><strong>Yêu cầu bổ sung</strong><p>{additionalInstructions.trim() || 'Không có yêu cầu bổ sung.'}</p></div><button className="button primary full" disabled={assigning} onClick={assignWork}>{assigning?'Đang giao việc…':`Giao việc cho ${areaToAssign}`}</button></div>:dialog==='escalate'?<div className="form-stack"><p>Chuyển cảnh báo <b>{currentAlert.id}</b> cho cấp quản lý tiếp theo.</p><label>Ghi chú bàn giao<textarea value={escalateNote} onChange={e=>setEscalateNote(e.target.value)} placeholder="Mô tả ngắn lý do chuyển cấp" /></label><button className="button primary full" onClick={escalate}>Xác nhận chuyển cấp</button></div>:dialog==='false'?<div className="form-stack"><p>Ghi rõ dấu hiệu thực tế để lưu lại kết quả đánh giá.</p><label>Lý do cảnh báo sai<textarea value={falseReason} onChange={e=>setFalseReason(e.target.value)} placeholder="Nhập lý do và bằng chứng kiểm tra" /></label><button className="button primary full" onClick={markFalse}>Xác nhận cảnh báo sai</button></div>:<div className="form-stack"><p>Kết quả và các mục checklist đã hoàn tất sẽ được ghi vào lịch sử xử lý.</p><button className="button primary full" onClick={complete}>Lưu kết quả và đóng cảnh báo</button></div>}
    </Dialog>}
    {referenceDocument&&<Dialog onClose={()=>setReferenceDocument(null)} title={referenceDocument.documentTitle}><ReferenceDocumentContent reference={referenceDocument} onClose={()=>setReferenceDocument(null)} /></Dialog>}
    {toast&&<div className="toast" role="status"><CheckCircle2 size={18}/>{toast}</div>}
  </div>;
}

function PageTitle({title,description,tools}:{title:string;description:ReactNode;tools?:ReactNode}){return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{tools&&<div className="heading-tools">{tools}</div>}</div>;}
function AreaSelect({value,onChange}:{value:string;onChange:(v:string)=>void}){return <label className="select-wrap"><MapPin size={16}/><select aria-label="Chọn khu" value={value} onChange={e=>onChange(e.target.value)}>{['Tất cả khu',...areas].map(a=><option key={a}>{a}</option>)}</select><ChevronDown size={15}/></label>;}
function StatusPill({status,text}:{status:Alert['status']|WorkOrder['status']|MachineStatus;text:string}){const kind=status in statusText?status as MachineStatus:orderStatusClass(status as Alert['status']|WorkOrder['status']);return <span className={`status-pill ${kind}`}>{text}</span>;}
function Dialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){return <div className="scrim" role="presentation" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><section className="dialog panel" role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button className="icon-button" aria-label="Đóng hộp thoại" onClick={onClose}><X size={19}/></button></header>{children}</section></div>;}
function Empty({icon,title,body}:{icon:ReactNode;title:string;body:string}){return <div className="empty-state"><span>{icon}</span><h3>{title}</h3><p>{body}</p></div>;}
function MaintenanceBrief({recommendations,references,loading,error,feedback,setFeedback,onSource,onSubmit,submitting,submitted}:{recommendations:MaintenanceBriefPayload['recommendations'];references:MaintenanceReference[];loading:boolean;error:string;feedback:Record<string,string>;setFeedback:Dispatch<SetStateAction<Record<string,string>>>;onSource:(referenceId:string)=>void;onSubmit:()=>void;submitting:boolean;submitted:boolean}){
  if(loading)return <div className="brief-state" role="status"><span className="eyebrow">HƯỚNG DẪN THEO THIẾT BỊ</span><h2>Đang tải khuyến nghị</h2></div>;
  if(error)return <div className="brief-state" role="alert"><span className="eyebrow">HƯỚNG DẪN THEO THIẾT BỊ</span><h2>Chưa tải được hướng dẫn</h2><p>{error}</p></div>;
  if(recommendations.length===0)return <div className="brief-state"><span className="eyebrow">HƯỚNG DẪN THEO THIẾT BỊ</span><h2>Chưa có khuyến nghị</h2></div>;
  return <div className="brief-content"><header className="brief-heading"><div><span className="eyebrow">HƯỚNG DẪN THEO THIẾT BỊ</span><h2>Khuyến nghị bảo trì</h2><p>Tham khảo nội dung và ghi nhận mức độ phù hợp sau khi kiểm tra.</p></div><span className="brief-count">{recommendations.length} khuyến nghị</span></header>{submitted&&<div className="feedback-saved" role="status"><CheckCircle2 size={18}/><span>Đã ghi nhận phản hồi</span></div>}<div className="recommendation-list">{recommendations.map((item,index)=>{const reference=references.find(ref=>ref.id===item.referenceId);return <article className={`recommendation-card ${submitted?'is-submitted':''}`} key={item.id}><header className="recommendation-heading"><span className="recommendation-index">{String(index+1).padStart(2,'0')}</span><h3>{item.title}</h3>{reference&&<button className="source-link" onClick={()=>onSource(reference.id)} aria-label={`Mở sổ tay, mục ${reference.section.match(/\d+(?:\.\d+)?/)?.[0] ?? reference.section}`}><BookOpen size={15}/><span>Mục {reference.section.match(/\d+(?:\.\d+)?/)?.[0] ?? reference.section}</span></button>}{submitted&&feedback[item.id]&&<span className="saved-decision">{feedback[item.id]==='yes'?'Phù hợp':'Chưa phù hợp'}</span>}</header><p className="recommendation-body">{item.body}</p><div className="recommendation-feedback"><div className="feedback-options"><button type="button" disabled={submitted} aria-pressed={feedback[item.id]==='yes'} className={feedback[item.id]==='yes'?'feedback-selected':''} onClick={()=>setFeedback(prev=>({...prev,[item.id]:prev[item.id]==='yes'?'':'yes'}))}><Check size={15}/>Phù hợp</button><button type="button" disabled={submitted} aria-pressed={feedback[item.id]==='no'} className={feedback[item.id]==='no'?'feedback-selected':''} onClick={()=>setFeedback(prev=>({...prev,[item.id]:prev[item.id]==='no'?'':'no'}))}>Chưa phù hợp</button></div><textarea disabled={submitted} aria-label={`Ghi chú cho ${item.title}`} placeholder="Ghi chú (không bắt buộc)" value={feedback[`${item.id}-note`]||''} onChange={e=>setFeedback(prev=>({...prev,[`${item.id}-note`]:e.target.value}))}/></div></article>;})}</div>{!submitted&&<footer className="feedback-submitbar"><div><strong>Phản hồi của bạn</strong><span>Đánh giá ít nhất một khuyến nghị trước khi gửi.</span></div><button className="button primary" type="button" onClick={onSubmit} disabled={submitting}>{submitting?'Đang ghi nhận…':'Ghi nhận phản hồi'}</button></footer>}</div>;
}

function ReferenceDocumentContent({reference,onClose}:{reference:MaintenanceReference;onClose:()=>void}){return <div className="reference-document"><div className="reference-document-meta"><span className="reference-source"><BookOpen size={15}/>{reference.sourceLabel}</span>{reference.isSample&&<span className="reference-sample">Nội dung mẫu</span>}</div><h3>{reference.section}</h3><div className="reference-citation"><span>{reference.documentTitle}</span><span>{reference.version}</span><span>Trang {reference.page}</span></div><section className="reference-excerpt"><span className="eyebrow">ĐOẠN TRÍCH</span><p>{reference.excerpt}</p></section><section className="reference-points"><h4>Điểm cần ghi nhận</h4><ul>{reference.keyPoints.map(point=><li key={point}>{point}</li>)}</ul></section><div className="reference-related"><span>Khuyến nghị liên quan</span><strong>{reference.recommendationTitle}</strong></div><button className="button primary reference-close" onClick={onClose}>Đóng</button></div>;}

export default App;
