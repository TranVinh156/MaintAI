-- =============================================================================
-- MaintAI — V003: Outbox cho Worker & RAG, sự kiện đẩy về thiết bị, quyền CRUD
--
-- Theo hình 1 của "Thiết kế kiến trúc" (docs/Thiết-kế-kiến-trúc.pdf):
--   (10) Database lưu dữ liệu cần cảnh báo sang Outbox
--   (11) Worker đọc yêu cầu từ Outbox
-- Outbox là bảng trong cùng CSDL, nên yêu cầu sinh brief được ghi trong CÙNG
-- transaction với cảnh báo: không thể có cảnh báo mà mất yêu cầu, hay ngược lại.
--
-- Không sửa V001/V002. Chỉ thêm bảng, trigger và quyền.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Bảng outbox
-- -----------------------------------------------------------------------------
CREATE TABLE outbox_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type      text NOT NULL CHECK (event_type IN ('brief.requested')),
  aggregate_type  text NOT NULL CHECK (aggregate_type IN ('brief')),
  aggregate_id    bigint NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'PROCESSING', 'DONE', 'DEAD')),
  attempts        smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at    timestamptz NOT NULL DEFAULT now(),   -- lùi lại khi retry (backoff)
  locked_at       timestamptz,
  locked_by       text,
  processed_at    timestamptz,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status IN ('DONE', 'DEAD')) = (processed_at IS NOT NULL)),
  CHECK (status <> 'PROCESSING' OR (locked_at IS NOT NULL AND locked_by IS NOT NULL)),
  CHECK (status <> 'DEAD' OR last_error IS NOT NULL)
);
-- Hàng đợi của worker: chỉ quét các event chưa xong.
CREATE INDEX outbox_events_ready ON outbox_events (available_at, id) WHERE status IN ('PENDING', 'PROCESSING');
CREATE INDEX outbox_events_aggregate ON outbox_events (aggregate_type, aggregate_id);

-- -----------------------------------------------------------------------------
-- 2. Cảnh báo nguy cơ hỏng mới mở => tự tạo job brief (bước 10)
--    SECURITY DEFINER: vai trò app không cần quyền ghi outbox trực tiếp.
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_alert_request_brief() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO briefs (alert_id) VALUES (NEW.id);
  RETURN NULL;
END $$;

CREATE TRIGGER alerts_request_brief AFTER INSERT ON alerts
  FOR EACH ROW WHEN (NEW.kind = 'FAILURE_RISK') EXECUTE FUNCTION fn_alert_request_brief();

-- Mỗi job brief PENDING (tự động hoặc người dùng bấm tạo lại) => một event outbox.
CREATE FUNCTION fn_brief_to_outbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
  VALUES ('brief.requested', 'brief', NEW.id,
          jsonb_build_object('brief_id', NEW.id, 'alert_id', NEW.alert_id))
  RETURNING id INTO v_id;
  -- Đánh thức worker (gửi khi COMMIT). Mất notify cũng không sao: worker vẫn quét định kỳ.
  PERFORM pg_notify('maintai_outbox', v_id::text);
  RETURN NULL;
END $$;

CREATE TRIGGER briefs_to_outbox AFTER INSERT ON briefs
  FOR EACH ROW WHEN (NEW.status = 'PENDING') EXECUTE FUNCTION fn_brief_to_outbox();

-- Brief đổi trạng thái => báo cho server để đẩy về thiết bị (SSE, bước 6).
CREATE FUNCTION fn_brief_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_notify('maintai_events', jsonb_build_object(
    'type', 'brief.updated', 'briefId', NEW.id, 'alertId', NEW.alert_id, 'status', NEW.status)::text);
  RETURN NULL;
END $$;

CREATE TRIGGER briefs_notify AFTER UPDATE OF status ON briefs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_brief_notify();

-- -----------------------------------------------------------------------------
-- 3. Quyền
-- -----------------------------------------------------------------------------
-- Worker: đọc và cập nhật trạng thái xử lý của outbox, không tạo/xoá event.
GRANT SELECT, UPDATE (status, attempts, available_at, locked_at, locked_by, processed_at, last_error)
  ON outbox_events TO maintai_worker;
-- Api và analyst: chỉ đọc (trang giám sát backlog).
GRANT SELECT ON outbox_events TO maintai_api, maintai_analyst;

-- CRUD danh mục thiết bị qua API admin. machines.status KHÔNG nằm trong danh sách cột:
-- trạng thái máy vẫn chỉ đổi qua fn_machine_set_status. Không có DELETE: máy ngừng dùng
-- được đánh dấu decommissioned_on (FK không cascade, lịch sử phải giữ nguyên).
GRANT INSERT (code, area_id, machine_type_code, commissioned_on, decommissioned_on),
      UPDATE (code, area_id, machine_type_code, commissioned_on, decommissioned_on)
  ON machines TO maintai_api;
GRANT INSERT (code, name), UPDATE (code, name) ON areas TO maintai_api;
GRANT INSERT, DELETE ON shift_schedules TO maintai_api;

COMMIT;
