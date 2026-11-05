import { useState } from 'react';
import { Plus, Users } from 'lucide-react';
import { useStaff } from '@/app/management';
import { useWorkspace } from '@/app/workspace';
import { AreaSelect } from '@/components/common/AreaSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { SkillBadge } from '@/components/common/SkillBadge';
import { Stat } from '@/components/common/Stat';
import { TableCard } from '@/components/common/TableCard';
import { ToneBadge } from '@/components/common/ToneBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { StaffUser } from '@/domain';
import { RequiresApi } from '@/features/shared/RequiresApi';
import { ALL_AREAS } from '@/lib/constants';
import { SkillsDialog } from './SkillsDialog';
import { StaffFormDialog } from './StaffFormDialog';

const ROLE_FILTERS = [
  { value: 'all', label: 'Tất cả' }, { value: 'technician', label: 'Kỹ thuật viên' }, { value: 'shift_lead', label: 'Trưởng ca' },
  { value: 'other', label: 'Khác' },
] as const;

const hasExpiredCert = (u: StaffUser) => u.skills.some(s => s.isSafetyCert && !s.valid);

export function StaffPage() {
  const { isAdmin } = useWorkspace();
  const { staff, skills, error, loading, save, setActive, setSkills } = useStaff();
  const [area, setArea] = useState<string>(ALL_AREAS);
  const [roleFilter, setRoleFilter] = useState<(typeof ROLE_FILTERS)[number]['value']>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<StaffUser | 'new' | null>(null);
  const [skillUser, setSkillUser] = useState<StaffUser | null>(null);

  const rows = staff.filter(u =>
    (area === ALL_AREAS || u.area === area)
    && (roleFilter === 'all' || (roleFilter === 'other' ? !['technician', 'shift_lead'].includes(u.role) : u.role === roleFilter))
    && (!search || `${u.fullName} ${u.employeeCode ?? ''} ${u.username ?? ''} ${u.phone ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const techs = staff.filter(u => u.role === 'technician' && u.isActive);

  return (
    <RequiresApi>
      <PageHeader
        title="Nhân viên"
        description="Tài khoản, khu phụ trách và chứng chỉ an toàn."
        actions={<>
          <AreaSelect value={area} onChange={setArea} />
          <SearchInput value={search} onValueChange={setSearch} placeholder="Tìm tên, mã, SĐT" />
          {isAdmin && <Button onClick={() => setEditing('new')}><Plus />Thêm nhân viên</Button>}
        </>}
      />
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="mb-4.5 grid grid-cols-2 gap-2 sm:grid-cols-4 md:gap-3.5">
        <Stat layout="boxed" label="Kỹ thuật viên đang hoạt động" value={techs.length} />
        <Stat layout="boxed" label="Chứng chỉ an toàn hết hạn" value={techs.filter(hasExpiredCert).length} tone="danger" />
        <Stat layout="boxed" label="Sắp hết hạn (30 ngày)" value={techs.filter(u => u.skills.some(s => s.expiringSoon)).length} />
        <Stat layout="boxed" label="Tài khoản bị khoá" value={staff.filter(u => !u.isActive).length} tone="muted" />
      </div>
      <ToggleGroup type="single" variant="chip" spacing={2} value={roleFilter} onValueChange={v => v && setRoleFilter(v as typeof roleFilter)} aria-label="Lọc theo vai trò" className="mb-4">
        {ROLE_FILTERS.map(r => <ToggleGroupItem key={r.value} value={r.value}>{r.label}</ToggleGroupItem>)}
      </ToggleGroup>

      {loading ? <Skeleton className="h-72 w-full" /> : (
        <TableCard>
          {rows.length === 0 ? <EmptyState icon={<Users />} title="Không có nhân viên phù hợp" /> : (
            <Table className="min-w-245">
              <TableHeader>
                <TableRow>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead>Vai trò</TableHead>
                  <TableHead>Khu</TableHead>
                  <TableHead>Liên hệ</TableHead>
                  <TableHead>Kỹ năng & chứng chỉ</TableHead>
                  <TableHead>Việc đang giữ</TableHead>
                  {isAdmin && <TableHead><span className="sr-only">Thao tác</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(u => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <span className="block font-semibold">{u.fullName}</span>
                      <span className="text-xs text-muted-foreground">{u.employeeCode ?? '—'}{u.jobTitle ? ` · ${u.jobTitle}` : ''}</span>
                      {!u.isActive && <ToneBadge tone="neutral" size="sm" className="mt-1">Đã khoá</ToneBadge>}
                    </TableCell>
                    <TableCell>{u.roleName}</TableCell>
                    <TableCell>{u.area ?? '—'}</TableCell>
                    <TableCell className="text-xs">
                      <span className="block">{u.phone ?? u.username ?? '—'}</span>
                      <span className="text-muted-foreground">{u.email ?? ''}</span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex max-w-90 flex-wrap gap-1">
                        {u.skills.map(s => <SkillBadge key={s.code} skill={s} />)}
                        {u.skills.length === 0 && <span className="text-xs text-muted-foreground">—</span>}
                      </span>
                    </TableCell>
                    <TableCell>{u.openWorkOrders}</TableCell>
                    {isAdmin && (
                      <TableCell>
                        <span className="flex gap-3">
                          <Button variant="link" onClick={() => setEditing(u)}>Sửa</Button>
                          <Button variant="link" onClick={() => setSkillUser(u)}>Chứng chỉ</Button>
                          <Button variant="link" onClick={() => void setActive(u.id, !u.isActive)}>{u.isActive ? 'Khoá' : 'Mở khoá'}</Button>
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TableCard>
      )}

      {editing && (
        <StaffFormDialog key={editing === 'new' ? 'new' : editing.id} open onOpenChange={v => { if (!v) setEditing(null); }}
          user={editing === 'new' ? null : editing} onSave={save} />
      )}
      {skillUser && <SkillsDialog user={skillUser} skills={skills} onClose={() => setSkillUser(null)} onSave={g => setSkills(skillUser.id, g)} />}
    </RequiresApi>
  );
}
