import { MapPin } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ALL_AREAS, AREAS } from '@/lib/constants';

interface AreaSelectProps {
  value: string;
  onChange: (value: string) => void;
  /** Thêm lựa chọn "Tất cả khu". Mặc định có. */
  includeAll?: boolean;
}

/** Bộ lọc khu trên toolbar trang. */
export function AreaSelect({ value, onChange, includeAll = true }: AreaSelectProps) {
  const options = includeAll ? [ALL_AREAS, ...AREAS] : [...AREAS];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger variant="filter" size="sm" aria-label="Chọn khu" className="min-w-36">
        <MapPin />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(area => <SelectItem key={area} value={area}>{area}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
