import { DescriptionList } from '@/components/common/DescriptionList';
import { ToneBadge } from '@/components/common/ToneBadge';
import type { EquipmentStatus } from '@/domain';
import { alertMeaning, readingQualityNote } from '@/lib/status';

/**
 * "Tình trạng thiết bị" trên trang hướng dẫn (yêu cầu 2.3): số đo của bản ghi đã mở cảnh báo, kết quả mô hình và ý
 * nghĩa cảnh báo. Hệ thống dựng từ dữ liệu, không qua LLM, nên không mang nhãn "AI soạn".
 * Tiêu đề là h2: các mục khuyến nghị là h3, và bước an toàn phải là h3 đầu tiên (AC-06).
 */
export function EquipmentStatusCard({ status }: { status: EquipmentStatus }) {
  const source = status.source === 'ML' ? `Mô hình ${status.modelVersion ?? 'ML'}` : (status.modelVersion ?? 'Rule Engine');
  const qualityNote = status.dataQuality ? readingQualityNote[status.dataQuality] : undefined;
  const repeated = status.hitCount != null && status.hitCount > 1 ? ` · cảnh báo lặp ${status.hitCount} lần` : '';
  return (
    <section aria-labelledby="equipment-status-title" className="grid gap-3 rounded-xl border bg-card px-4 py-4 sm:px-5">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 id="equipment-status-title" className="text-base leading-snug font-semibold tracking-[-.15px]">Tình trạng thiết bị</h2>
        <ToneBadge tone="neutral" size="sm" title="Số đo cảm biến và kết quả mô hình do hệ thống ghi nhận, không qua AI soạn thảo.">
          Số liệu hệ thống
        </ToneBadge>
        <span className="text-[13px] text-muted-foreground sm:ml-auto">{status.machineId} · {status.alertId}</span>
      </header>

      <p className="max-w-[76ch] text-[15px] leading-relaxed">{alertMeaning(status)}</p>
      {qualityNote && <p className="text-[13px] text-warning">{qualityNote}</p>}

      {status.readings.length > 0 && (
        <DescriptionList
          columns={3}
          items={status.readings.map(r => ({
            label: r.label,
            value: (
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="tabular-nums">{r.value}{r.unit ? ` ${r.unit}` : ''}</span>
                {r.riskFactor && <ToneBadge tone="warning" size="sm">Yếu tố rủi ro</ToneBadge>}
              </span>
            ),
          }))}
        />
      )}

      {status.riskFactors.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">Yếu tố làm tăng nguy cơ nhiều nhất theo mô hình</p>
          <ul className="list-disc pl-5 text-[13px] leading-relaxed">
            {status.riskFactors.map(f => <li key={f}>{f}</li>)}
          </ul>
        </div>
      )}
      {status.ruleHits.length > 0 && <p className="text-[13px]">Luật kỹ thuật báo: {status.ruleHits.join(', ')}</p>}

      <p className="text-xs text-muted-foreground">Nguồn: {source} · bản ghi lúc {status.readingAt}{repeated}</p>
    </section>
  );
}
