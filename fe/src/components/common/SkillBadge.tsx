import { ShieldCheck } from 'lucide-react';
import type { SkillRef, UserSkill } from '@/domain';
import { formatDate } from '@/lib/format';
import { skillTone } from '@/lib/status';
import { ToneBadge } from './ToneBadge';

/**
 * Kỹ năng / chứng chỉ. Với chứng chỉ của một người (UserSkill): đỏ = hết hạn, vàng = hết hạn trong 30 ngày.
 * Với yêu cầu của công việc (SkillRef): chứng chỉ an toàn hiện biểu tượng khiên.
 */
export function SkillBadge({ skill, size = 'sm' }: { skill: SkillRef | UserSkill; size?: 'default' | 'sm' }) {
  const held = 'valid' in skill;
  const tone = held ? skillTone(skill) : skill.isSafetyCert ? 'warning' : 'neutral';
  const suffix = held && skill.expiresOn ? (skill.valid ? ` · đến ${formatDate(skill.expiresOn)}` : ' · hết hạn') : '';
  return (
    <ToneBadge tone={tone} size={size} title={held && skill.expiresOn ? `Hết hạn ${formatDate(skill.expiresOn)}` : undefined}>
      {skill.isSafetyCert && <ShieldCheck aria-hidden />}
      {skill.name}{suffix}
    </ToneBadge>
  );
}
