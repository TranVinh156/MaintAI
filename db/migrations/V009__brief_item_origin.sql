-- =============================================================================
-- MaintAI — V009: nguồn gốc nội dung từng mục brief (đánh dấu đoạn do LLM sinh)
--   brief_items trước đây không ghi ai viết nội dung, nên giao diện không phân biệt được:
--     LLM       bước / điều chưa chắc chắn do mô hình ngôn ngữ soạn (đã qua Guard)
--     TEMPLATE  bước chép từ checklist chuẩn (checklist_template_items) khi dùng STATIC_FALLBACK
--     SYSTEM    câu cố định do hệ thống chèn: "Điều chưa chắc chắn" mặc định của Guard, lý do dự phòng
--   Khối an toàn (brief_safety_chunks) và đoạn trích sổ tay luôn là nguyên văn, không nằm ở bảng này.
-- =============================================================================
BEGIN;

ALTER TABLE brief_items ADD COLUMN origin text;

-- Dữ liệu cũ: suy ra từ loại nội dung. Câu mặc định của Guard (Guard.DEFAULT_UNCERTAINTY) không có
-- trích dẫn và trùng nguyên văn tiêu đề + nội dung.
UPDATE brief_items i
SET origin = CASE
  WHEN c.kind = 'STATIC_FALLBACK' AND i.kind = 'STEP' THEN 'TEMPLATE'
  WHEN c.kind = 'STATIC_FALLBACK' THEN 'SYSTEM'
  WHEN i.kind = 'UNCERTAINTY'
       AND i.title = 'Nguyên nhân chưa được xác nhận'
       AND i.body = 'Hệ thống chỉ ước lượng nguy cơ từ dữ liệu cảm biến; kết luận cuối cùng dựa trên kiểm tra thực tế.'
       AND NOT EXISTS (SELECT 1 FROM brief_item_citations ic WHERE ic.brief_item_id = i.id) THEN 'SYSTEM'
  ELSE 'LLM' END
FROM brief_contents c
WHERE c.id = i.content_id;

-- Không DEFAULT: worker phải nói rõ nguồn gốc mỗi lần ghi, quên thì lỗi chứ không gắn nhãn sai.
ALTER TABLE brief_items ALTER COLUMN origin SET NOT NULL;
ALTER TABLE brief_items
  ADD CONSTRAINT brief_items_origin_check CHECK (origin IN ('LLM', 'TEMPLATE', 'SYSTEM')),
  ADD CONSTRAINT brief_items_template_is_step CHECK (origin <> 'TEMPLATE' OR kind = 'STEP'),
  ADD CONSTRAINT brief_items_system_is_uncertainty CHECK (origin <> 'SYSTEM' OR kind = 'UNCERTAINTY'),
  -- Guard chỉ chấm nội dung LLM; template và câu hệ thống không bao giờ bị loại.
  ADD CONSTRAINT brief_items_only_llm_rejected CHECK (guardrail_verdict = 'ACCEPTED' OR origin = 'LLM');

-- Thêm cột cuối view (CREATE OR REPLACE giữ nguyên GRANT hiện có).
CREATE OR REPLACE VIEW v_brief_display_items AS
SELECT b.id AS brief_id, b.alert_id, b.status AS brief_status, i.id AS item_id, i.ordinal, i.kind,
       i.title, i.body, ref.chunk_id, ref.ref AS citation_ref, ref.document_title, ref.doc_version,
       ref.section_code, ref.heading, ref.page_label, ref.is_sample, i.origin
FROM briefs b
JOIN brief_items i ON i.content_id = b.content_id AND i.guardrail_verdict = 'ACCEPTED'
LEFT JOIN brief_item_citations c ON c.brief_item_id = i.id
LEFT JOIN v_kb_chunk_refs ref ON ref.chunk_id = c.chunk_id;

COMMIT;
