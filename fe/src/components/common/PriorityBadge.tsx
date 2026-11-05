import type { Priority } from '@/domain';
import { priorityLabel, priorityTone } from '@/lib/status';
import { ToneBadge } from './ToneBadge';

/** Mức ưu tiên của công việc. Mức "Thường" chỉ hiện khi `showNormal`. */
export function PriorityBadge({ priority, showNormal = false, size }: { priority?: Priority; showNormal?: boolean; size?: 'default' | 'sm' }) {
  if (!priority || (priority === 2 && !showNormal)) return null;
  return <ToneBadge tone={priorityTone[priority]} size={size}>{priorityLabel[priority]}</ToneBadge>;
}
