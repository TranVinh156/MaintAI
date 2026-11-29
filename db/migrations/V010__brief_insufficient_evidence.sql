-- =============================================================================
-- MaintAI — V010: thông báo "không đủ bằng chứng" và lý do dùng checklist chuẩn
--
-- Yêu cầu 2.3: "Nếu không đủ bằng chứng, hệ thống phải thông báo và chuyển sang quy trình kiểm tra thủ công."
-- Trước V010 worker gộp trường hợp này vào FALLBACK và chỉ ghi lý do vào log, nên KTV không biết vì sao
-- không có hướng dẫn do AI soạn. Từ V010:
--   * INSUFFICIENT_EVIDENCE kèm nội dung như FALLBACK (checklist chuẩn + khối an toàn nguyên văn), tức là
--     vừa thông báo vừa chuyển sang kiểm tra thủ công. V001 bắt trạng thái này KHÔNG có content_id.
--   * briefs.fallback_reason: lý do viết cho người dùng, chỉ có ở INSUFFICIENT_EVIDENCE / FALLBACK.
--     Chi tiết kỹ thuật (thông điệp lỗi của LLM…) vẫn chỉ nằm trong log của worker.
-- =============================================================================
BEGIN;

ALTER TABLE briefs ADD COLUMN fallback_reason text;

-- Ràng buộc V001 "(status IN ('READY', 'FALLBACK')) = (content_id IS NOT NULL)" không đặt tên:
-- tìm theo định nghĩa thay vì đoán tên tự sinh. STRICT: phải khớp đúng một ràng buộc.
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO STRICT v_name FROM pg_constraint
  WHERE conrelid = 'briefs'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%content_id IS NOT NULL%';
  EXECUTE format('ALTER TABLE briefs DROP CONSTRAINT %I', v_name);
END $$;

ALTER TABLE briefs
  ADD CONSTRAINT briefs_content_when_shown
    CHECK ((status IN ('READY', 'INSUFFICIENT_EVIDENCE', 'FALLBACK')) = (content_id IS NOT NULL)),
  -- Thiếu bằng chứng thì PHẢI nói rõ vì sao.
  ADD CONSTRAINT briefs_insufficient_evidence_has_reason
    CHECK (status <> 'INSUFFICIENT_EVIDENCE' OR nullif(btrim(fallback_reason), '') IS NOT NULL),
  ADD CONSTRAINT briefs_reason_only_on_fallback
    CHECK (fallback_reason IS NULL OR status IN ('INSUFFICIENT_EVIDENCE', 'FALLBACK'));

GRANT UPDATE (fallback_reason) ON briefs TO maintai_worker;

COMMIT;
