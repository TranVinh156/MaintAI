import { BookOpen, Check, CheckCircle2 } from 'lucide-react';
import { useWorkspace } from '@/app/workspace';
import { Eyebrow } from '@/components/common/Eyebrow';
import { OriginBadge } from '@/components/common/OriginBadge';
import { Alert, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { MaintenanceReference } from '@/domain';
import { briefEmptyState, OPEN_WORK_ORDER } from '@/lib/status';
import { referenceExamples } from '@/mocks/demo-data';
import { BriefNotice } from './BriefNotice';
import { EquipmentStatusCard } from './EquipmentStatusCard';
import { RegenerateBrief } from './RegenerateBrief';

const EYEBROW = 'Hướng dẫn theo thiết bị';
const sectionNumber = (reference: MaintenanceReference) => reference.section.match(/\d+(?:\.\d+)?/)?.[0] ?? reference.section;

function BriefState({ title, body, loading, role }: { title: string; body?: string; loading?: boolean; role?: 'status' | 'alert' }) {
  return (
    <div role={role} className="grid gap-2 py-2">
      <Eyebrow>{EYEBROW}</Eyebrow>
      <h2 className="text-[22px] font-semibold tracking-[-.45px]">{title}</h2>
      {body && <p className="text-sm text-muted-foreground">{body}</p>}
      {loading && <div className="mt-3 grid gap-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>}
    </div>
  );
}

export function MaintenanceBrief() {
  const {
    maintenanceBrief, briefLoading, briefError, feedback, setFeedback, feedbackSubmitted: submitted, savingFeedback,
    submitRecommendationFeedback, setReferenceDocument, currentOrder, regenerateBrief, regeneratingBrief,
  } = useWorkspace();
  const { recommendations, references, llmModel, status, kind, summary, fallbackReason, equipmentStatus, canRegenerate, regeneration } = maintenanceBrief;
  const hasAiContent = recommendations.some(item => item.origin === 'LLM');
  // Số đo không phụ thuộc LLM: hiện cả khi hướng dẫn còn đang soạn hoặc soạn lỗi.
  const equipment = equipmentStatus ? <EquipmentStatusCard status={equipmentStatus} /> : null;
  // Công việc đã đóng thì không tạo lại (server cũng chặn).
  const regenerate = currentOrder && OPEN_WORK_ORDER.includes(currentOrder.status) ? (
    <RegenerateBrief canRegenerate={canRegenerate} regeneration={regeneration} busy={regeneratingBrief} onRegenerate={regenerateBrief} />
  ) : null;

  if (briefLoading) return <BriefState role="status" title="Đang tải khuyến nghị" loading />;
  if (briefError) return <BriefState role="alert" title="Chưa tải được hướng dẫn" body={briefError} />;
  if (recommendations.length === 0) {
    const empty = status ? briefEmptyState[status] : undefined;
    const inFlight = status === 'PENDING' || status === 'GENERATING';
    return (
      <div className="grid gap-4.5">
        <BriefState role={inFlight ? 'status' : undefined} title={empty?.title ?? 'Chưa có khuyến nghị'} body={empty?.body} loading={inFlight} />
        {regenerate}
        {equipment}
      </div>
    );
  }

  const openSource = (referenceId: string) => {
    const reference = references.find(item => item.id === referenceId) ?? Object.values(referenceExamples).find(item => item.id === referenceId);
    if (reference) setReferenceDocument(reference);
  };

  return (
    <div className="grid gap-4.5">
      <header className="flex flex-col items-start justify-between gap-4 border-b pb-4 sm:flex-row">
        <div>
          <Eyebrow>{EYEBROW}</Eyebrow>
          <h2 className="mt-1 mb-1.5 text-[22px] font-semibold tracking-[-.45px]">Khuyến nghị bảo trì</h2>
          <p className="text-sm leading-normal text-muted-foreground">Tham khảo nội dung và ghi nhận mức độ phù hợp sau khi kiểm tra.</p>
          {hasAiContent && (
            <p className="mt-1 text-[13px] leading-normal text-muted-foreground">
              Mục gắn nhãn <strong className="font-semibold text-foreground/80">AI soạn</strong> do mô hình ngôn ngữ viết dựa trên sổ tay và có thể sai.
              Mở mục sổ tay để đối chiếu nguyên văn trước khi thực hiện.
            </p>
          )}
        </div>
        <Badge variant="outline">{recommendations.length} khuyến nghị</Badge>
      </header>

      <BriefNotice status={status} reason={fallbackReason} />
      {regenerate}
      {equipment}
      {kind === 'GENERATED' && summary && (
        <div className="flex flex-wrap items-start gap-2">
          <p className="max-w-[76ch] text-[15px] leading-relaxed">{summary}</p>
          <OriginBadge origin="LLM" model={llmModel} />
        </div>
      )}

      {submitted && (
        <Alert variant="success" role="status">
          <CheckCircle2 />
          <AlertTitle>Đã ghi nhận phản hồi</AlertTitle>
        </Alert>
      )}

      <div className="grid gap-3">
        {recommendations.map((item, index) => {
          const reference = references.find(ref => ref.id === item.referenceId);
          const decision = feedback[item.id];
          const noteKey = `${item.id}-note`;
          return (
            <Card key={item.id} variant="inset" data-submitted={submitted || undefined} data-origin={item.origin} className="gap-3 px-4 py-4 sm:px-5 data-submitted:bg-card">
              <header className="flex flex-wrap items-center gap-3">
                <span className="grid size-8.5 flex-none place-items-center rounded-sm border bg-info-soft text-xs font-semibold text-info">{String(index + 1).padStart(2, '0')}</span>
                <h3 className="text-base leading-snug font-semibold tracking-[-.15px]">{item.title}</h3>
                {item.origin && <OriginBadge origin={item.origin} model={llmModel} />}
                {reference && (
                  <Button variant="secondary" size="xs" className="rounded-sm" onClick={() => openSource(reference.id)} aria-label={`Mở sổ tay, mục ${sectionNumber(reference)}`}>
                    <BookOpen />Mục {sectionNumber(reference)}
                  </Button>
                )}
                {submitted && decision && <Badge variant="info" className="ml-auto">{decision === 'yes' ? 'Phù hợp' : 'Chưa phù hợp'}</Badge>}
              </header>
              <p className="max-w-[76ch] text-[15px] leading-relaxed text-foreground/90 sm:text-base">{item.body}</p>
              <div className="grid items-center gap-2 border-t pt-2.5 sm:grid-cols-[auto_minmax(180px,1fr)]">
                <ToggleGroup
                  type="single"
                  variant="chip"
                  size="sm"
                  spacing={1.5}
                  disabled={submitted}
                  value={decision ?? ''}
                  onValueChange={v => setFeedback(prev => ({ ...prev, [item.id]: v }))}
                  aria-label={`Mức độ phù hợp của ${item.title}`}
                >
                  <ToggleGroupItem value="yes"><Check />Phù hợp</ToggleGroupItem>
                  <ToggleGroupItem value="no">Chưa phù hợp</ToggleGroupItem>
                </ToggleGroup>
                <Textarea
                  disabled={submitted}
                  aria-label={`Ghi chú cho ${item.title}`}
                  placeholder="Ghi chú (không bắt buộc)"
                  value={feedback[noteKey] || ''}
                  onChange={e => setFeedback(prev => ({ ...prev, [noteKey]: e.target.value }))}
                  className="min-h-9.5 py-2"
                />
              </div>
            </Card>
          );
        })}
      </div>

      {!submitted && (
        <footer className="flex flex-col items-stretch justify-between gap-4 border-t pt-4 sm:flex-row sm:items-center">
          <div className="grid gap-1">
            <strong className="text-sm font-semibold">Phản hồi của bạn</strong>
            <span className="text-xs leading-snug text-muted-foreground">Đánh giá ít nhất một khuyến nghị trước khi gửi.</span>
          </div>
          <Button className="sm:min-w-38" onClick={submitRecommendationFeedback} disabled={savingFeedback}>
            {savingFeedback ? 'Đang ghi nhận…' : 'Ghi nhận phản hồi'}
          </Button>
        </footer>
      )}
    </div>
  );
}
