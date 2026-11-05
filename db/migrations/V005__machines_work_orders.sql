-- =============================================================================
-- MaintAI — V005: phân hệ quản lý, giai đoạn 1 (docs/thiet-ke-phan-he-quan-ly.md)
--   * Hồ sơ máy: tên, hãng, model, số serial, vị trí, độ quan trọng A/B/C.
--   * Lệnh công việc: mức ưu tiên, hạn, ngày đến hạn PM; lịch sử work_order_events do trigger ghi.
--   * v_pm_due tính hạn kế tiếp từ pm_due_on (không trôi khi lệnh PM được sinh sớm).
-- Không sửa V001–V004. Hàm mới thu hồi EXECUTE của PUBLIC rồi cấp đích danh.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Hồ sơ máy
--    criticality chỉ dùng để sắp thứ tự xử lý; KHÔNG ảnh hưởng việc tạo cảnh báo (FR-03).
-- -----------------------------------------------------------------------------
ALTER TABLE machines
  ADD COLUMN name           text CHECK (name IS NULL OR btrim(name) <> ''),
  ADD COLUMN manufacturer   text,
  ADD COLUMN model          text,
  ADD COLUMN serial_no      text UNIQUE CHECK (serial_no IS NULL OR btrim(serial_no) <> ''),
  ADD COLUMN location_note  text,
  ADD COLUMN notes          text,
  ADD COLUMN criticality    char(1) NOT NULL DEFAULT 'B' CHECK (criticality IN ('A', 'B', 'C'));

GRANT INSERT (name, manufacturer, model, serial_no, location_note, notes, criticality),
      UPDATE (name, manufacturer, model, serial_no, location_note, notes, criticality)
  ON machines TO maintai_api;

-- -----------------------------------------------------------------------------
-- 2. Lệnh công việc: ưu tiên, hạn, ngày đến hạn PM
--    Giao đích danh dùng cột có sẵn: assignee_user_id khi PENDING_ACCEPT = người được chỉ định,
--    accepted_at = lúc người đó bấm tiếp nhận.
-- -----------------------------------------------------------------------------
ALTER TABLE work_orders
  ADD COLUMN priority   smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),   -- 1 khẩn · 2 thường · 3 thấp
  ADD COLUMN due_at     timestamptz,
  ADD COLUMN pm_due_on  date;

-- Lệnh PM (nếu có) tạo trước V005: lấy ngày tạo làm ngày đến hạn.
UPDATE work_orders SET pm_due_on = (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
WHERE origin = 'PM' AND pm_due_on IS NULL;

ALTER TABLE work_orders ADD CONSTRAINT work_orders_pm_due_on CHECK ((origin = 'PM') = (pm_due_on IS NOT NULL));
-- Job sinh PM chạy lại / chạy song song không tạo trùng một kỳ.
CREATE UNIQUE INDEX work_orders_pm_due_uq ON work_orders (pm_plan_id, pm_due_on) WHERE pm_plan_id IS NOT NULL;
CREATE INDEX work_orders_assignee ON work_orders (assignee_user_id, status) WHERE assignee_user_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Lịch sử lệnh công việc (FR-09). Chỉ trigger ghi => không thể đổi trạng thái mà thiếu sự kiện.
--    Người thực hiện / trace / ghi chú do backend đặt trong transaction:
--      SELECT set_config('maintai.actor_user_id', '42', true), set_config('maintai.trace_id', '...', true)
-- -----------------------------------------------------------------------------
CREATE TABLE work_order_events (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id     bigint NOT NULL REFERENCES work_orders,
  event_type        text NOT NULL CHECK (event_type IN ('CREATED', 'ASSIGNED', 'STATUS')),
  from_status       text,
  to_status         text NOT NULL,
  assigned_area_id  smallint NOT NULL REFERENCES areas,   -- ảnh chụp tại thời điểm sự kiện
  assignee_user_id  bigint REFERENCES users,
  actor_kind        text NOT NULL CHECK (actor_kind IN ('USER', 'SYSTEM')),
  actor_user_id     bigint REFERENCES users,
  note              text,
  trace_id          uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((actor_kind = 'USER') = (actor_user_id IS NOT NULL)),
  CHECK ((event_type = 'CREATED') = (from_status IS NULL))
);
CREATE INDEX work_order_events_wo ON work_order_events (work_order_id, created_at, id);
CREATE TRIGGER work_order_events_append_only BEFORE UPDATE OR DELETE ON work_order_events
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER work_order_events_no_truncate BEFORE TRUNCATE ON work_order_events
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();

-- Bổ sung lịch sử cho lệnh đã có trước V005 (suy từ các mốc thời gian sẵn có).
INSERT INTO work_order_events (work_order_id, event_type, from_status, to_status, assigned_area_id, assignee_user_id,
                               actor_kind, actor_user_id, note, created_at)
SELECT w.id, 'CREATED', NULL, 'PENDING_ACCEPT', w.assigned_area_id, NULL,
       CASE WHEN w.created_by IS NULL THEN 'SYSTEM' ELSE 'USER' END, w.created_by, 'Bổ sung khi nâng cấp V005', w.created_at
FROM work_orders w
UNION ALL
SELECT w.id, 'STATUS', 'PENDING_ACCEPT', 'IN_PROGRESS', w.assigned_area_id, w.assignee_user_id,
       'USER', w.assignee_user_id, 'Bổ sung khi nâng cấp V005', w.accepted_at
FROM work_orders w WHERE w.accepted_at IS NOT NULL AND w.assignee_user_id IS NOT NULL
UNION ALL
SELECT w.id, 'STATUS', CASE WHEN w.accepted_at IS NULL THEN 'PENDING_ACCEPT' ELSE 'IN_PROGRESS' END, w.status,
       w.assigned_area_id, w.assignee_user_id,
       CASE WHEN w.assignee_user_id IS NULL THEN 'SYSTEM' ELSE 'USER' END, w.assignee_user_id,
       'Bổ sung khi nâng cấp V005', w.completed_at
FROM work_orders w WHERE w.completed_at IS NOT NULL;

CREATE FUNCTION fn_work_order_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor  bigint := nullif(current_setting('maintai.actor_user_id', true), '')::bigint;
  v_trace  uuid   := nullif(current_setting('maintai.trace_id', true), '')::uuid;
  v_note   text   := nullif(current_setting('maintai.note', true), '');
  v_type   text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_type := 'CREATED';
    v_actor := coalesce(v_actor, NEW.created_by);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    v_type := 'STATUS';
  ELSIF NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
     OR NEW.assigned_area_id IS DISTINCT FROM OLD.assigned_area_id THEN
    v_type := 'ASSIGNED';
  ELSE
    RETURN NULL;   -- sửa tiêu đề, hạn, ưu tiên... chỉ vào audit_log
  END IF;

  INSERT INTO work_order_events (work_order_id, event_type, from_status, to_status, assigned_area_id, assignee_user_id,
                                 actor_kind, actor_user_id, note, trace_id)
  VALUES (NEW.id, v_type, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, NEW.assigned_area_id,
          NEW.assignee_user_id, CASE WHEN v_actor IS NULL THEN 'SYSTEM' ELSE 'USER' END, v_actor, v_note, v_trace);
  RETURN NULL;
END $$;

CREATE TRIGGER work_orders_log AFTER INSERT OR UPDATE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION fn_work_order_log();

-- -----------------------------------------------------------------------------
-- 4. Hạn PM kế tiếp = pm_due_on của kỳ gần nhất + interval_days (hoặc starts_on nếu chưa có kỳ nào).
--    Giữ nguyên các cột cũ (CREATE OR REPLACE chỉ cho thêm cột ở cuối).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_pm_due AS
SELECT p.id AS pm_plan_id, p.machine_id, p.title, p.interval_days, last_wo.created_at AS last_generated_at,
       CASE WHEN last_wo.pm_due_on IS NULL THEN p.starts_on
            ELSE last_wo.pm_due_on + p.interval_days END AS next_due_on,
       EXISTS (SELECT 1 FROM work_orders o WHERE o.pm_plan_id = p.id
               AND o.status IN ('PENDING_ACCEPT', 'IN_PROGRESS')) AS has_open_work_order
FROM pm_plans p
LEFT JOIN LATERAL (
  SELECT w.created_at, w.pm_due_on FROM work_orders w
  WHERE w.pm_plan_id = p.id ORDER BY w.pm_due_on DESC, w.created_at DESC LIMIT 1
) last_wo ON true
WHERE p.retired_at IS NULL;

-- -----------------------------------------------------------------------------
-- 5. Quyền
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION fn_work_order_log() FROM PUBLIC;
GRANT SELECT ON work_order_events TO maintai_api, maintai_analyst;

COMMIT;
