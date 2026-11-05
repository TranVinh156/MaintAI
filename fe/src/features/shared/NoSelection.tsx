import { ClipboardList } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';

/** Hiển thị khi trang chi tiết chưa có bản ghi (đang tải từ API hoặc danh sách rỗng). */
export function NoSelection() {
  return <EmptyState icon={<ClipboardList />} title="Chưa có dữ liệu" description="Đang tải từ máy chủ hoặc chưa có mục nào để hiển thị." />;
}
