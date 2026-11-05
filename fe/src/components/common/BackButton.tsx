import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="link" size="sm" className="mb-4" onClick={onClick}>
      <ArrowLeft />
      {label}
    </Button>
  );
}
