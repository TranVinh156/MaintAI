import { LoaderCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { MaintenanceBriefPayload } from '@/domain';

type Props = Pick<MaintenanceBriefPayload, 'canRegenerate' | 'regeneration'> & {
  busy: boolean;
  onRegenerate: () => void;
};

/**
 * "Tạo lại hướng dẫn" khi brief lỗi hoặc phải dùng checklist chuẩn. Server quyết định khi nào được bấm
 * (`canRegenerate`): brief do AI soạn trúng cache, còn thiếu bằng chứng thì cho cùng kết quả, nên không có nút.
 * Trong lúc soạn lại, KTV vẫn xem nội dung cũ; trang tự cập nhật khi xong.
 */
export function RegenerateBrief({ canRegenerate, regeneration, busy, onRegenerate }: Props) {
  const running = regeneration?.status === 'PENDING' || regeneration?.status === 'GENERATING';
  if (running) {
    return (
      <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        Đang soạn lại hướng dẫn. Trang tự cập nhật khi xong.
      </p>
    );
  }
  if (!canRegenerate) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={onRegenerate} disabled={busy}>
        <RefreshCw aria-hidden />{busy ? 'Đang gửi yêu cầu…' : 'Tạo lại hướng dẫn'}
      </Button>
      {regeneration?.status === 'ERROR' && (
        <span role="alert" className="text-[13px] text-destructive">Lần tạo lại gần nhất không thành công.</span>
      )}
    </div>
  );
}
