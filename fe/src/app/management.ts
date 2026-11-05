import { useEffect, useState, type DependencyList } from 'react';
import { toast } from 'sonner';
import { api, apiConfigured } from '@/api';
import type {
  AbsenceReason, CreateWorkOrderInput, MachineInput, Priority, SkillGrant, StaffInput, WorkOrder,
} from '@/domain';
import { useWorkspace } from './workspace';

/**
 * State + hành động của phân hệ quản lý (máy, nhân viên, ca trực, công việc, báo cáo).
 * Giống app/workspace.tsx: feature chỉ gọi hook ở đây, không gọi API hay toast trực tiếp.
 * Mọi tài nguyên tự tải lại khi có sự kiện SSE (workspace.dataVersion).
 */

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export interface Resource<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

function useResource<T>(load: () => Promise<T>, deps: DependencyList, enabled = true): Resource<T> {
  const { dataVersion } = useWorkspace();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!apiConfigured || !enabled) return;
    let cancelled = false;
    setLoading(true);
    load()
      .then(d => { if (!cancelled) { setData(d); setError(''); } })
      .catch((e: unknown) => { if (!cancelled) setError(message(e, 'Không tải được dữ liệu.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, dataVersion, nonce, enabled]);
  return { data, error, loading, reload: () => setNonce(n => n + 1) };
}

/** Chạy một hành động: toast thành công/lỗi, trả về kết quả hoặc undefined khi lỗi. */
async function run<T>(action: () => Promise<T>, success?: string | ((result: T) => string)): Promise<T | undefined> {
  try {
    const result = await action();
    if (success) toast.success(typeof success === 'function' ? success(result) : success);
    return result;
  } catch (e) {
    toast.error(message(e, 'Thao tác không thành công.'));
    return undefined;
  }
}

// ---------------------------------------------------------------- máy

export function useAdminMachines(includeDecommissioned = false) {
  const res = useResource(() => api.getAdminMachines(includeDecommissioned), [includeDecommissioned]);
  const save = async (code: string | null, input: MachineInput) => {
    const r = await run(() => (code ? api.updateMachine(code, input) : api.createMachine(input)),
      m => (code ? `Đã cập nhật ${m.code}.` : `Đã thêm máy ${m.code}.`));
    if (r) res.reload();
    return r;
  };
  const decommission = async (code: string) => {
    const r = await run(() => api.decommissionMachine(code), `Đã ngừng sử dụng ${code}.`);
    if (r) res.reload();
    return r;
  };
  return { ...res, machines: res.data ?? [], save, decommission };
}

export function useMachineProfile(code: string | null, enabled = true) {
  return useResource(() => api.getMachineProfile(code!), [code], code !== null && enabled);
}

/** Trang máy: hồ sơ + sửa / ngừng sử dụng. Đổi khu => backend cấp mã mới, trang chuyển sang mã đó. */
export function useMachineAdmin(code: string | null, enabled: boolean) {
  const { openMachine, machineTab } = useWorkspace();
  const profile = useMachineProfile(code, enabled);
  const save = async (_code: string | null, input: MachineInput) => {
    const r = await run(() => api.updateMachine(code!, input), m => (m.code === code ? `Đã cập nhật ${m.code}.` : `Đã chuyển máy, mã mới ${m.code}.`));
    if (r) { if (r.code !== code) openMachine(r.code, machineTab); else profile.reload(); }
    return r;
  };
  const decommission = async () => {
    const r = await run(() => api.decommissionMachine(code!), `Đã ngừng sử dụng ${code}.`);
    if (r) profile.reload();
    return r;
  };
  return { ...profile, save, decommission };
}

export function useAreas() {
  return useResource(() => api.getAreas(), []);
}

// ---------------------------------------------------------------- nhân viên

export function useStaff(enabled = true) {
  const staff = useResource(() => api.getStaff(), [], enabled);
  const skills = useResource(() => api.getSkills(), [], enabled);
  const save = async (id: number | null, input: StaffInput) => {
    const r = await run(() => (id ? api.updateStaff(id, input) : api.createStaff(input)),
      u => (id ? `Đã cập nhật ${u.fullName}.` : `Đã tạo tài khoản ${u.fullName}.`));
    if (r) staff.reload();
    return r;
  };
  const setActive = async (id: number, active: boolean) => {
    const r = await run(() => api.setStaffActive(id, active), u => (active ? `Đã mở khoá ${u.fullName}.` : `Đã khoá ${u.fullName}.`));
    if (r) staff.reload();
    return r;
  };
  const setSkills = async (id: number, grants: SkillGrant[]) => {
    const r = await run(() => api.setStaffSkills(id, grants), u => `Đã cập nhật chứng chỉ của ${u.fullName}.`);
    if (r) { staff.reload(); skills.reload(); }
    return r;
  };
  return {
    staff: staff.data ?? [], skills: skills.data ?? [], error: staff.error || skills.error,
    loading: staff.loading && !staff.data, save, setActive, setSkills,
  };
}

export function useMyProfile() {
  return useResource(() => api.getMyProfile(), []);
}

// ---------------------------------------------------------------- ca trực

export function useShiftDefinitions() {
  return useResource(() => api.getShiftDefinitions(), []);
}

/** Lịch ca một tuần (from = thứ Hai) của một khu (hoặc mọi khu khi area rỗng). */
export function useShiftWeek(from: string, to: string, areaCode?: string) {
  const { isLead } = useWorkspace();
  const shifts = useResource(() => api.getShifts(from, to, areaCode), [from, to, areaCode]);
  const absences = useResource(() => api.getAbsences(from, to), [from, to], isLead);
  const reload = () => { shifts.reload(); absences.reload(); };

  const saveShift = async (existingId: number | null, body: { areaCode: string; date: string; shiftCode: string; leadId: number | null; techIds: number[] }) => {
    const r = await run(
      () => (existingId ? api.setShiftMembers(existingId, { leadId: body.leadId, techIds: body.techIds }) : api.createShift(body)),
      s => `Đã lưu ${s.shiftName} ${s.area} ngày ${s.date.split('-').reverse().slice(0, 2).join('/')}.`,
    );
    if (r) reload();
    return r;
  };
  const deleteShift = async (id: number) => {
    const r = await run(() => api.deleteShift(id).then(() => true), 'Đã xoá ca.');
    if (r) reload();
    return r;
  };
  const copyWeek = async (fromWeekStart: string, toWeekStart: string) => {
    const r = await run(() => api.copyWeek({ areaCode, fromWeekStart, toWeekStart }),
      c => `Đã tạo ${c.createdShifts} ca, xếp ${c.copiedMembers} lượt người${c.skipped.length ? `, bỏ qua ${c.skipped.length}` : ''}.`);
    if (r) reload();
    return r;
  };
  const addAbsence = async (body: { userId: number; startsOn: string; endsOn: string; reason: AbsenceReason; note?: string }) => {
    const r = await run(() => api.createAbsence(body),
      a => (a.removedFromShifts ? `Đã ghi nghỉ và gỡ khỏi ${a.removedFromShifts} ca chưa bắt đầu.` : 'Đã ghi nghỉ.'));
    if (r) reload();
    return r;
  };
  const removeAbsence = async (id: number) => {
    const r = await run(() => api.deleteAbsence(id).then(() => true), 'Đã xoá lượt nghỉ.');
    if (r) reload();
    return r;
  };
  return {
    shifts: shifts.data ?? [], absences: absences.data ?? [], error: shifts.error || absences.error,
    loading: shifts.loading && !shifts.data, saveShift, deleteShift, copyWeek, addAbsence, removeAbsence,
  };
}

export function useCurrentShifts() {
  const res = useResource(() => api.getCurrentShifts(), []);
  const handover = async (shiftId: number, note: string, receivedById: number | null) => {
    const r = await run(() => api.handoverShift(shiftId, { note, receivedById }), s => `Đã bàn giao ${s.shiftName} ${s.area}.`);
    if (r) res.reload();
    return r;
  };
  return { ...res, current: res.data ?? [], handover };
}

export function useMyShifts(from: string, to: string) {
  return useResource(() => api.getMyShifts(from, to), [from, to]);
}

// ---------------------------------------------------------------- công việc

/** Nguồn gợi ý người nhận: theo cảnh báo (trước khi giao), theo công việc (giao lại), hoặc theo chứng chỉ (tạo mới). */
export type CandidateSource =
  | { kind: 'alert'; code: string }
  | { kind: 'work-order'; code: string }
  | { kind: 'skills'; skills: string[] };

/** Gợi ý người nhận: KTV đủ chứng chỉ, đang trực, cùng khu… xếp trước. */
export function useCandidates(source: CandidateSource | null, areaCode: string) {
  const { isLead } = useWorkspace();
  const key = source === null ? '' : source.kind === 'skills' ? `skills:${source.skills.join(',')}` : `${source.kind}:${source.code}`;
  return useResource(
    () => {
      const s = source!;
      if (s.kind === 'alert') return api.getAlertCandidates(s.code, areaCode);
      if (s.kind === 'work-order') return api.getWorkOrderCandidates(s.code, areaCode);
      return api.getCandidates(areaCode, s.skills);
    },
    [key, areaCode],
    source !== null && isLead,
  );
}

export function useWorkOrderForm(enabled: boolean) {
  const { upsertOrder } = useWorkspace();
  const templates = useResource(() => api.getChecklistTemplates(), [], enabled);
  const machines = useResource(() => api.getAdminMachines(), [], enabled);
  const create = async (input: CreateWorkOrderInput) => {
    const r = await run(() => api.createWorkOrder(input), o => `Đã tạo ${o.id}${o.assignee ? ` và giao cho ${o.assignee}` : ` cho ${o.area}`}.`);
    if (r) upsertOrder(r);
    return r;
  };
  return { templates: templates.data ?? [], machines: machines.data ?? [], create };
}

/** Chi tiết + lịch sử + giờ công + phụ tùng của một công việc (trưởng ca và KTV). */
export function useWorkOrderDetail(code: string | null) {
  const { upsertOrder, isLead } = useWorkspace();
  const enabled = code !== null;
  const order = useResource(() => api.getWorkOrder(code!), [code], enabled);
  const events = useResource(() => api.getWorkOrderEvents(code!), [code], enabled);
  const labor = useResource(() => api.getWorkOrderLabor(code!), [code], enabled);
  const parts = useResource(() => api.getWorkOrderParts(code!), [code], enabled);
  const spareParts = useResource(() => api.getSpareParts(), [], enabled);

  const after = (o: WorkOrder | undefined) => {
    if (!o) return o;
    upsertOrder(o);
    order.reload();
    events.reload();
    return o;
  };
  const update = async (patch: { title?: string; instructions?: string; priority?: Priority; dueAt?: string | null; clearDueAt?: boolean }) =>
    after(await run(() => api.updateWorkOrder(code!, patch), 'Đã lưu thay đổi.'));
  const reassign = async (areaCode: string | null, assigneeId: number | null, assigneeName: string | null, note?: string) =>
    after(await run(() => api.reassignWorkOrder(code!, { areaCode, assigneeId, note }),
      `Đã giao lại ${code} cho ${assigneeName ?? 'cả khu'}.`));
  const cancel = async (reason: string) => after(await run(() => api.cancelWorkOrder(code!, reason), `Đã huỷ ${code}.`));
  const addLabor = async (startedAt: string, endedAt: string, note?: string) => {
    const r = await run(() => api.addWorkOrderLabor(code!, { startedAt, endedAt, note }), 'Đã ghi giờ công.');
    if (r) labor.reload();
    return r;
  };
  const issuePart = async (partId: number, quantity: number, note?: string) => {
    const r = await run(() => api.issueSparePart(partId, code!, quantity, note), p => `Đã xuất ${quantity} ${p.unit} ${p.name}.`);
    if (r) { parts.reload(); spareParts.reload(); }
    return r;
  };
  return {
    order: order.data, events: events.data ?? [], labor: labor.data, parts: parts.data ?? [], spareParts: spareParts.data ?? [],
    error: order.error, loading: order.loading && !order.data, canManage: isLead,
    update, reassign, cancel, addLabor, issuePart,
  };
}

/** Chạy ngay job sinh lệnh PM (bình thường job tự chạy mỗi giờ). */
export const generatePm = () =>
  run(() => api.generatePm(), r => (r.created.length ? `Đã sinh ${r.created.length} lệnh PM: ${r.created.join(', ')}.` : 'Không có kế hoạch PM nào đến hạn.'));

// ---------------------------------------------------------------- báo cáo

export function useShiftReport(from: string, to: string, areaCode?: string) {
  return useResource(() => api.getShiftReport(from, to, areaCode), [from, to, areaCode]);
}
