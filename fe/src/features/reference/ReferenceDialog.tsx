import { BookOpen } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { Eyebrow } from '@/components/common/Eyebrow';
import { NoteBlock } from '@/components/common/NoteBlock';
import { OriginBadge } from '@/components/common/OriginBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Đoạn trích tài liệu bảo trì được dẫn nguồn trong checklist / khuyến nghị. */
export function ReferenceDialog() {
  const { referenceDocument: reference, setReferenceDocument } = useWorkspace();
  return (
    <Dialog open={reference !== null} onOpenChange={open => { if (!open) setReferenceDocument(null); }}>
      {reference && (
        <DialogContent className="gap-4.5">
          <DialogHeader>
            <DialogTitle>{reference.documentTitle}</DialogTitle>
            <DialogDescription className="sr-only">Đoạn trích {reference.section}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground"><BookOpen className="size-4" />{reference.sourceLabel}</span>
            {reference.isSample && <Badge variant="success" size="sm">Nội dung mẫu</Badge>}
          </div>
          <h3 className="text-[19px] leading-snug font-semibold tracking-[-.25px]">{reference.section}</h3>
          <div className="flex flex-wrap gap-2">
            {[reference.documentTitle, reference.version, `Trang ${reference.page}`].map(item => (
              <span key={item} className="rounded-sm border bg-card px-2.25 py-1.75 text-xs text-foreground/75">{item}</span>
            ))}
          </div>
          <section className="rounded-md border border-l-[3px] border-l-primary bg-background px-4.5 py-4">
            <Eyebrow>Đoạn trích</Eyebrow>
            <p className="mt-2 text-sm leading-[1.7] text-foreground/85">{reference.excerpt}</p>
          </section>
          <section>
            <h4 className="mb-2 text-sm font-semibold">Điểm cần ghi nhận</h4>
            <ul className="grid list-disc gap-2 pl-5 text-[13px] leading-normal text-foreground/75">
              {reference.keyPoints.map(point => <li key={point}>{point}</li>)}
            </ul>
          </section>
          <NoteBlock title="Khuyến nghị liên quan" surface="card">
            <span className="inline-flex flex-wrap items-center gap-2">
              {reference.recommendationTitle}
              {reference.recommendationOrigin && <OriginBadge origin={reference.recommendationOrigin} />}
            </span>
          </NoteBlock>
          <DialogFooter>
            <DialogClose asChild><Button className="sm:min-w-30">Đóng</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
