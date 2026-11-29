import { BookOpen, Sparkles } from 'lucide-react';
import type { ContentOrigin } from '@/domain';
import { contentOrigin } from '@/lib/status';
import { ToneBadge } from './ToneBadge';

/**
 * Nguồn gốc nội dung khuyến nghị: đánh dấu rõ đoạn do AI (LLM) soạn để KTV phân biệt với văn bản
 * nguyên văn của sổ tay / checklist chuẩn. Nhãn và tone lấy từ `lib/status`.
 */
export function OriginBadge({ origin, model, size = 'sm' }: { origin: ContentOrigin; model?: string | null; size?: 'default' | 'sm' }) {
  const { label, tone, hint } = contentOrigin[origin];
  const title = origin === 'LLM' && model ? `${hint} Mô hình: ${model}.` : hint;
  return (
    <ToneBadge tone={tone} size={size} title={title}>
      {origin === 'LLM' && <Sparkles aria-hidden />}
      {origin === 'HANDBOOK' && <BookOpen aria-hidden />}
      {label}
    </ToneBadge>
  );
}
