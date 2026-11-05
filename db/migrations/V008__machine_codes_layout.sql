-- =============================================================================
-- MaintAI — V008: mã máy theo loại + khu, và vị trí máy trên mặt bằng xưởng
--   * Mã máy mới = <loại máy><mã khu><4 chữ số>, ví dụ CNCA0001 (máy CNC số 1 của Khu A).
--     Số thứ tự đếm riêng theo từng cặp (loại, khu). Mã cũ dạng CNC-04 được đổi tại chỗ:
--     đánh số lại theo thứ tự số cũ trong từng khu (CNC-16 là máy đầu tiên của Khu B -> CNCB0001).
--   * Vị trí trên mặt bằng: layout_bay = dãy máy (1 = dãy sát lối đi chính của xưởng),
--     layout_slot = vị trí trong dãy tính từ đầu hồi phía dock nhập/xuất. Kích thước lưới từng khu
--     nằm ở fe/src/lib/factory-layout.ts; DB chỉ chặn hai máy đang dùng chiếm cùng một ô.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Đổi định dạng mã máy
-- -----------------------------------------------------------------------------
ALTER TABLE machines DROP CONSTRAINT machines_code_check;

WITH old AS (
  SELECT m.id,
         substring(m.code FROM '^([A-Z]+)-') || a.code
           || lpad(row_number() OVER (PARTITION BY substring(m.code FROM '^([A-Z]+)-'), m.area_id
                                      ORDER BY substring(m.code FROM '([0-9]+)$')::int, m.id)::text, 4, '0') AS new_code
  FROM machines m
  JOIN areas a ON a.id = m.area_id
  WHERE m.code ~ '^[A-Z]+-[0-9]{2,}$'
)
UPDATE machines m SET code = old.new_code FROM old WHERE m.id = old.id;

-- Loại máy (chữ in hoa) + mã khu (areas.code: [A-Z0-9]{1,8}) + 4 chữ số.
ALTER TABLE machines ADD CONSTRAINT machines_code_check CHECK (code ~ '^[A-Z]{2,6}[A-Z0-9]{1,8}[0-9]{4}$');

-- Ghi chú vị trí do mock_data cũ sinh ("Dãy A, vị trí 1") không còn khớp bố trí mới -> bỏ.
UPDATE machines SET location_note = NULL WHERE location_note ~ '^Dãy [A-Z], vị trí [0-9]+$';

-- -----------------------------------------------------------------------------
-- 2. Vị trí máy trên mặt bằng
-- -----------------------------------------------------------------------------
ALTER TABLE machines
  ADD COLUMN layout_bay  smallint CHECK (layout_bay BETWEEN 1 AND 20),
  ADD COLUMN layout_slot smallint CHECK (layout_slot BETWEEN 1 AND 40),
  ADD CONSTRAINT machines_layout_pair CHECK ((layout_bay IS NULL) = (layout_slot IS NULL));

-- Máy đã ngừng dùng nhả ô cho máy thay thế.
CREATE UNIQUE INDEX machines_layout_uq ON machines (area_id, layout_bay, layout_slot)
  WHERE decommissioned_on IS NULL AND layout_bay IS NOT NULL;

GRANT INSERT (layout_bay, layout_slot), UPDATE (layout_bay, layout_slot) ON machines TO maintai_api;

-- Thêm cột vào cuối view (CREATE OR REPLACE chỉ cho phép nối thêm cột); quyền SELECT giữ nguyên.
CREATE OR REPLACE VIEW v_machine_overview AS
SELECT m.id, m.code, m.area_id, ar.name AS area_name, m.machine_type_code, m.status, m.status_changed_at,
       fn_area_in_shift(m.area_id, now()) AS in_shift,
       lr.id AS last_reading_id, lr.received_at AS last_seen_at, lr.quality_status,
       lr.air_temp_k, lr.process_temp_k, lr.rotational_speed_rpm, lr.torque_nm, lr.tool_wear_min,
       lp.mode AS prediction_mode, lp.risk_score, lp.alert_level, lp.model_version, lp.policy_version,
       top_ft.failure_type_code AS top_failure_type,
       ar.code AS area_code, m.layout_bay, m.layout_slot
FROM machines m
JOIN areas ar ON ar.id = m.area_id
LEFT JOIN LATERAL (
  SELECT r.* FROM sensor_readings r WHERE r.machine_id = m.id ORDER BY r.received_at DESC, r.id DESC LIMIT 1
) lr ON true
LEFT JOIN predictions lp ON lp.reading_id = lr.id AND lp.purpose = 'SERVING'
LEFT JOIN LATERAL (
  SELECT s.failure_type_code FROM prediction_failure_type_scores s
  WHERE s.prediction_id = lp.id ORDER BY s.score DESC LIMIT 1
) top_ft ON true
WHERE m.decommissioned_on IS NULL;

COMMIT;
