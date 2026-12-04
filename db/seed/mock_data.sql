-- =============================================================================
-- MaintAI — MOCK DATA danh mục (chạy SAU demo_data.sql, chỉ cho dev/demo)
--
-- Bổ sung những gì backend cần để chạy end-to-end:
--   * Mật khẩu demo dùng được (demo_data.sql cố ý để hash không hợp lệ).
--   * Đủ 20 người dùng như giả định của thiết kế: 4 trưởng ca + 16 kỹ thuật viên.
--   * API key cho sensor simulator (scope ingest).
--   * Tài liệu KB cho cả 4 loại hỏng, checklist theo loại hỏng, phụ tùng, kế hoạch PM.
-- Dữ liệu chuỗi thời gian (bản ghi cảm biến, dự đoán, cảnh báo, lệnh công việc) KHÔNG
-- nằm ở đây: nó được sinh qua đúng hot path của backend bằng
--   python -m scripts.seed_history     (xem backend/README.md)
-- để mọi dự đoán là kết quả thật của model và mọi chuyển trạng thái đi qua fn_alert_*.
--
-- MẬT KHẨU DEMO: maintai123 (mọi tài khoản trưởng ca/admin). OTP demo: xem OTP_DEV_CODE.
-- API KEY DEMO : mk_ingest_demo_7f3a9c2e5b1d4f60
-- KHÔNG CHẠY Ở MÔI TRƯỜNG THẬT. Idempotent: chạy lại không lỗi.
-- =============================================================================
BEGIN;

-- pbkdf2_sha256, 200 000 vòng, muối cố định (chỉ chấp nhận được vì là dữ liệu demo).
\set demo_hash 'pbkdf2_sha256$200000$bWFpbnRhaS1kZW1vLXNhbHQ=$ccWYFvXZIu+Ge2OMpAD1O/8itwvmdpl3/jOK8EuZk/U='

UPDATE users SET password_hash = :'demo_hash'
WHERE password_hash = '!demo-invalid-hash';

-- 3 trưởng ca còn lại (demo_data.sql đã có truongca.a).
INSERT INTO users (username, full_name, role_code, home_area_id, phone_e164, password_hash)
SELECT v.username, v.full_name, 'shift_lead', (SELECT id FROM areas WHERE code = v.area), NULL, :'demo_hash'
FROM (VALUES
  ('truongca.b', 'Hoàng Thị Lan',  'B'),
  ('truongca.c', 'Ngô Đức Mạnh',   'C'),
  ('truongca.d', 'Trịnh Thu Ngân', 'D')
) v(username, full_name, area)
ON CONFLICT DO NOTHING;

-- 12 kỹ thuật viên còn lại: 4 người mỗi khu (demo_data.sql đã có 1 người mỗi khu).
INSERT INTO users (username, full_name, role_code, home_area_id, phone_e164)
SELECT v.username, v.full_name, 'technician', (SELECT id FROM areas WHERE code = v.area), v.phone
FROM (VALUES
  ('ktv.binh',  'Phan Thanh Bình',  'A', '+84900000005'),
  ('ktv.chau',  'Lý Minh Châu',     'A', '+84900000006'),
  ('ktv.duc',   'Đặng Hữu Đức',     'A', '+84900000007'),
  ('ktv.em',    'Mai Thị Em',       'B', '+84900000008'),
  ('ktv.phuc',  'Hồ Văn Phúc',      'B', '+84900000009'),
  ('ktv.quang', 'Tạ Minh Quang',    'B', '+84900000010'),
  ('ktv.son',   'Lưu Hoàng Sơn',    'C', '+84900000011'),
  ('ktv.tam',   'Cao Thị Tâm',      'C', '+84900000012'),
  ('ktv.uyen',  'Dương Thu Uyên',   'C', '+84900000013'),
  ('ktv.vu',    'Kiều Anh Vũ',      'D', '+84900000014'),
  ('ktv.xuan',  'Chu Thị Xuân',     'D', '+84900000015'),
  ('ktv.yen',   'Quách Hải Yến',    'D', '+84900000016')
) v(username, full_name, area, phone)
ON CONFLICT DO NOTHING;

-- API key của simulator: lưu sha256 của key, không lưu key.
INSERT INTO api_keys (name, key_prefix, key_hash, scope, created_by)
VALUES ('sensor-simulator-demo', 'mk_ingest_',
        'ac842c15ef4938226f34a3bb065160613b1c79f4b3e1ffab46ac66a3bab472e1', 'ingest',
        (SELECT id FROM users WHERE username = 'admin'))
ON CONFLICT (name) DO NOTHING;

-- Knowledge base: một phiên bản KB cho mọi môi trường, sinh trong db/seed/demo_data.sql từ kb/ (kb/kb.json).
-- Trước đây seed dev có KB riêng gồm sổ tay mẫu; các phiên bản đó vẫn còn ở trạng thái archived trên DB cũ.

-- -----------------------------------------------------------------------------
-- Checklist theo loại hỏng (CHK-TOOL cho TWF đã có trong demo_data.sql)
-- -----------------------------------------------------------------------------
INSERT INTO checklist_templates (code, title, failure_type_code) VALUES
  ('CHK-HEAT',    'Kiểm tra tản nhiệt',             'HDF'),
  ('CHK-POWER',   'Kiểm tra công suất trục chính',  'PWF'),
  ('CHK-STRAIN',  'Kiểm tra quá ứng suất',          'OSF'),
  ('CHK-GENERAL', 'Kiểm tra tổng quát',             NULL)
ON CONFLICT (code) DO NOTHING;

INSERT INTO checklist_template_items (template_id, ordinal, label)
SELECT t.id, i.ordinal, i.label
FROM checklist_templates t
JOIN (VALUES
  ('CHK-HEAT', 1, 'Kiểm tra mức và lưu lượng dung dịch làm mát.'),
  ('CHK-HEAT', 2, 'Vệ sinh lưới lọc, quạt và khe thông gió.'),
  ('CHK-HEAT', 3, 'Ghi nhận nhiệt độ quy trình và nhiệt độ khí.'),
  ('CHK-HEAT', 4, 'Lưu kết quả quan sát vào cảnh báo.'),
  ('CHK-POWER', 1, 'Ghi nhận mô-men xoắn và tốc độ quay cùng thời điểm.'),
  ('CHK-POWER', 2, 'Kiểm tra dây đai và vòng bi trục chính.'),
  ('CHK-POWER', 3, 'Kiểm tra động cơ và biến tần.'),
  ('CHK-POWER', 4, 'Lưu kết quả quan sát vào cảnh báo.'),
  ('CHK-STRAIN', 1, 'Đối chiếu độ mòn dụng cụ và mô-men xoắn.'),
  ('CHK-STRAIN', 2, 'Rà soát lượng ăn dao của chương trình đang chạy.'),
  ('CHK-STRAIN', 3, 'Lên kế hoạch thay dụng cụ nếu cần.'),
  ('CHK-STRAIN', 4, 'Lưu kết quả quan sát vào cảnh báo.'),
  ('CHK-GENERAL', 1, 'Quan sát tình trạng chung của máy.'),
  ('CHK-GENERAL', 2, 'Ghi nhận thông số cảm biến hiện tại.'),
  ('CHK-GENERAL', 3, 'Lưu kết quả quan sát vào cảnh báo.')
) i(code, ordinal, label) ON t.code = i.code
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- Phụ tùng và tồn kho ban đầu (sổ cái chỉ ghi thêm => chỉ nhập khi chưa có dòng nào)
-- -----------------------------------------------------------------------------
INSERT INTO spare_parts (sku, name, unit, min_stock) VALUES
  ('TOOL-EM10',  'Dao phay ngón Ø10 carbide',  'cái',  10),
  ('TOOL-DR8',   'Mũi khoan Ø8 HSS-Co',        'cái',  10),
  ('COOL-5L',    'Dung dịch làm mát 5 lít',    'can',   4),
  ('BELT-SP',    'Dây đai trục chính',         'sợi',   2),
  ('BRG-6205',   'Vòng bi 6205-2RS',           'vòng',  4),
  ('FLT-COOL',   'Lưới lọc dung dịch làm mát', 'cái',   3)
ON CONFLICT (sku) DO NOTHING;

INSERT INTO spare_part_movements (spare_part_id, qty_delta, reason, actor_user_id, note)
SELECT sp.id, q.qty, 'RECEIPT', (SELECT id FROM users WHERE username = 'admin'), 'Tồn đầu kỳ (mock)'
FROM spare_parts sp
JOIN (VALUES ('TOOL-EM10', 24), ('TOOL-DR8', 8), ('COOL-5L', 12), ('BELT-SP', 3), ('BRG-6205', 6), ('FLT-COOL', 2))
  q(sku, qty) ON q.sku = sp.sku
WHERE NOT EXISTS (SELECT 1 FROM spare_part_movements m WHERE m.spare_part_id = sp.id);

-- -----------------------------------------------------------------------------
-- Kế hoạch bảo trì định kỳ (PM) cho vài máy mỗi khu
-- -----------------------------------------------------------------------------
INSERT INTO pm_plans (machine_id, checklist_template_id, title, interval_days, starts_on, created_by)
SELECT m.id, t.id, 'PM tuần · ' || m.code, 7, current_date + (m.id % 7)::int,
       (SELECT id FROM users WHERE username = 'truongca.a')
FROM machines m
JOIN checklist_templates t ON t.code = 'CHK-GENERAL'
WHERE m.code IN ('CNCA0001', 'CNCB0001', 'CNCC0001', 'CNCD0001')
  AND NOT EXISTS (SELECT 1 FROM pm_plans p WHERE p.machine_id = m.id);

-- =============================================================================
-- Phân hệ quản lý (V005–V007). Chỉ điền chỗ còn trống: không ghi đè dữ liệu người dùng đã sửa.
-- =============================================================================

-- Hồ sơ máy: hãng/model luân phiên, cứ 6 máy có 1 máy hạng A, cứ 5 máy có 1 máy hạng C.
-- Vị trí trên mặt bằng nằm ở layout_bay/layout_slot (demo_data.sql), không ghi vào location_note.
UPDATE machines m
   SET name = 'Máy phay CNC ' || m.code,
       manufacturer = (ARRAY['DMG Mori', 'Haas', 'Mazak', 'Okuma'])[n % 4 + 1],
       model = (ARRAY['DMU 50', 'VF-2', 'VCN-430A', 'Genos M560'])[n % 4 + 1],
       serial_no = 'SN-' || m.code || '-24',
       criticality = CASE WHEN n % 6 = 1 THEN 'A' WHEN n % 5 = 0 THEN 'C' ELSE 'B' END
  FROM (SELECT id, row_number() OVER (ORDER BY area_id, code)::int AS n FROM machines WHERE code ~ '^CNC[A-Z0-9]+[0-9]{4}$') x
 WHERE m.id = x.id AND m.name IS NULL;

-- Mã nhân viên và chức danh.
UPDATE users u
   SET employee_code = 'NV-' || lpad(u.id::text, 4, '0'),
       job_title = CASE u.role_code WHEN 'technician' THEN 'Kỹ thuật viên bảo trì'
                                    WHEN 'shift_lead' THEN 'Trưởng ca bảo trì'
                                    WHEN 'production_manager' THEN 'Quản lý sản xuất'
                                    WHEN 'ml_engineer' THEN 'Kỹ sư ML'
                                    ELSE 'Quản trị hệ thống' END
 WHERE u.employee_code IS NULL;

-- Chứng chỉ bắt buộc theo mẫu checklist: mọi việc mở máy cần LOTO; kiểm tra công suất cần thêm an toàn điện.
INSERT INTO checklist_template_skills (template_id, skill_code)
SELECT t.id, v.skill
FROM (VALUES ('CHK-TOOL', 'LOTO'), ('CHK-HEAT', 'LOTO'), ('CHK-POWER', 'LOTO'), ('CHK-POWER', 'ELEC-SAFE'),
             ('CHK-STRAIN', 'LOTO')) v(template, skill)
JOIN checklist_templates t ON t.code = v.template
ON CONFLICT DO NOTHING;

-- Chứng chỉ: hạn tính theo ngày chạy seed để demo luôn còn hiệu lực.
-- Ngoại lệ có chủ đích: LOTO của ktv.duc đã hết hạn => demo việc chặn cứng (D2).
INSERT INTO user_skills (user_id, skill_code, certified_on, expires_on, granted_by)
SELECT u.id, 'LOTO',
       current_date - 300,
       CASE WHEN u.username = 'ktv.duc' THEN current_date - 10 ELSE current_date + 65 END,
       (SELECT id FROM users WHERE username = 'admin')
FROM users u WHERE u.role_code IN ('technician', 'shift_lead')
ON CONFLICT DO NOTHING;

INSERT INTO user_skills (user_id, skill_code, certified_on, expires_on, granted_by)
SELECT u.id, 'ELEC-SAFE', current_date - 200, current_date + 530, (SELECT id FROM users WHERE username = 'admin')
FROM users u
WHERE u.username IN ('ktv.an', 'ktv.giang', 'ktv.hoa', 'ktv.khanh', 'ktv.binh', 'ktv.em', 'ktv.son', 'ktv.vu',
                     'truongca.a', 'truongca.b', 'truongca.c', 'truongca.d')
ON CONFLICT DO NOTHING;

INSERT INTO user_skills (user_id, skill_code, certified_on, expires_on, granted_by)
SELECT u.id, v.skill, current_date - 400, NULL, (SELECT id FROM users WHERE username = 'admin')
FROM (VALUES ('ktv.an', 'TOOL-CHANGE'), ('ktv.binh', 'COOLING'), ('ktv.chau', 'DRIVE'), ('ktv.duc', 'SPINDLE'),
             ('ktv.giang', 'TOOL-CHANGE'), ('ktv.em', 'COOLING'), ('ktv.phuc', 'DRIVE'), ('ktv.quang', 'SPINDLE'),
             ('ktv.hoa', 'TOOL-CHANGE'), ('ktv.son', 'COOLING'), ('ktv.tam', 'DRIVE'), ('ktv.uyen', 'SPINDLE'),
             ('ktv.khanh', 'TOOL-CHANGE'), ('ktv.vu', 'COOLING'), ('ktv.xuan', 'DRIVE'), ('ktv.yen', 'SPINDLE'),
             ('ktv.an', 'SPINDLE'), ('ktv.giang', 'DRIVE'), ('ktv.hoa', 'COOLING'), ('ktv.khanh', 'DRIVE')) v(username, skill)
JOIN users u ON u.username = v.username
ON CONFLICT DO NOTHING;

-- Nghỉ phép mẫu: ktv.chau nghỉ 2 ngày, bắt đầu từ ngày kia.
INSERT INTO user_absences (user_id, starts_on, ends_on, reason, note, created_by)
SELECT u.id, current_date + 2, current_date + 3, 'LEAVE', 'Nghỉ phép năm (mock)', (SELECT id FROM users WHERE username = 'truongca.a')
FROM users u WHERE u.username = 'ktv.chau'
  AND NOT EXISTS (SELECT 1 FROM user_absences a WHERE a.user_id = u.id);

-- Lịch ca: 7 ngày trước tới 13 ngày tới, thứ 2–7, CA1 và CA2 mỗi khu.
-- CA1: trưởng ca của khu + 2 KTV đầu; CA2: 2 KTV còn lại. Chỉ xếp người cho ca VỪA tạo ở lần chạy này,
-- nên chạy lại seed không đè lên lịch người dùng đã sửa.
-- Hai câu lệnh riêng: trigger BEFORE của shift_members phải thấy dòng shifts đã chèn.
CREATE TEMP TABLE seed_new_shifts (id bigint, area_id smallint, shift_definition_id smallint, work_date date) ON COMMIT DROP;
WITH ins AS (
  INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by)
  SELECT a.id, d.id, day::date, (SELECT id FROM users WHERE username = 'admin')
  FROM areas a
  CROSS JOIN shift_definitions d
  CROSS JOIN generate_series(current_date - 7, current_date + 13, interval '1 day') day
  WHERE d.code IN ('CA1', 'CA2') AND extract(isodow FROM day) BETWEEN 1 AND 6
  ON CONFLICT DO NOTHING
  RETURNING id, area_id, shift_definition_id, work_date
)
INSERT INTO seed_new_shifts SELECT * FROM ins;

WITH new_shifts AS (SELECT * FROM seed_new_shifts),
techs AS (
  SELECT u.id, u.home_area_id, row_number() OVER (PARTITION BY u.home_area_id ORDER BY u.id) AS rn
  FROM users u WHERE u.role_code = 'technician' AND u.disabled_at IS NULL
),
roster AS (
  SELECT s.id AS shift_id, t.id AS user_id, 'TECH' AS role_in_shift, s.work_date
  FROM new_shifts s
  JOIN shift_definitions d ON d.id = s.shift_definition_id
  JOIN techs t ON t.home_area_id = s.area_id
   AND ((d.code = 'CA1' AND t.rn IN (1, 2)) OR (d.code = 'CA2' AND t.rn IN (3, 4)))
  UNION ALL
  SELECT s.id, u.id, 'LEAD', s.work_date
  FROM new_shifts s
  JOIN shift_definitions d ON d.id = s.shift_definition_id AND d.code = 'CA1'
  JOIN users u ON u.role_code = 'shift_lead' AND u.home_area_id = s.area_id AND u.disabled_at IS NULL
)
INSERT INTO shift_members (shift_id, user_id, role_in_shift)
SELECT r.shift_id, r.user_id, r.role_in_shift FROM roster r
WHERE NOT EXISTS (SELECT 1 FROM user_absences a
                  WHERE a.user_id = r.user_id AND r.work_date BETWEEN a.starts_on AND a.ends_on)
ON CONFLICT DO NOTHING;

COMMIT;
