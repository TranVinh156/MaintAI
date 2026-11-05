-- =============================================================================
-- MaintAI — dữ liệu tra cứu bắt buộc (chạy sau migrations, mọi môi trường)
-- Idempotent: chạy lại không lỗi.
-- =============================================================================
BEGIN;

INSERT INTO roles (code, name_vi) VALUES
  ('technician',         'Kỹ thuật viên'),
  ('shift_lead',         'Trưởng ca'),
  ('production_manager', 'Quản lý sản xuất'),
  ('ml_engineer',        'Kỹ sư ML'),
  ('admin',              'Quản trị hệ thống')
ON CONFLICT (code) DO UPDATE SET name_vi = EXCLUDED.name_vi;

INSERT INTO machine_types (code, name_vi) VALUES
  ('L', 'Loại L (chất lượng thấp)'),
  ('M', 'Loại M (chất lượng trung bình)'),
  ('H', 'Loại H (chất lượng cao)')
ON CONFLICT (code) DO UPDATE SET name_vi = EXCLUDED.name_vi;

INSERT INTO failure_types (code, name_vi, description) VALUES
  ('TWF', 'Mòn dụng cụ',  'Tool wear failure'),
  ('HDF', 'Tản nhiệt',    'Heat dissipation failure'),
  ('PWF', 'Công suất',    'Power failure'),
  ('OSF', 'Quá ứng suất', 'Overstrain failure'),
  ('RNF', 'Ngẫu nhiên',   'Random failure')
ON CONFLICT (code) DO UPDATE SET name_vi = EXCLUDED.name_vi, description = EXCLUDED.description;

-- Khớp models/model_card.json -> features
INSERT INTO feature_definitions (name, label_vi, unit, is_derived) VALUES
  ('Type_L',                  'Loại máy L',          NULL,        false),
  ('Type_M',                  'Loại máy M',          NULL,        false),
  ('Type_H',                  'Loại máy H',          NULL,        false),
  ('Air temperature [K]',     'Nhiệt độ khí',        'K',         false),
  ('Process temperature [K]', 'Nhiệt độ quy trình',  'K',         false),
  ('Rotational speed [rpm]',  'Tốc độ quay',         'vòng/phút', false),
  ('Torque [Nm]',             'Mô-men xoắn',         'Nm',        false),
  ('Tool wear [min]',         'Độ mòn dụng cụ',      'phút',      false),
  ('Power [W]',               'Công suất',           'W',         true),
  ('TempDiff [K]',            'Chênh lệch nhiệt độ', 'K',         true),
  ('Strain [minNm]',          'Ứng suất tích luỹ',   'min·Nm',    true),
  ('StrainRatio',             'Tỉ lệ ứng suất',      NULL,        true)
ON CONFLICT (name) DO UPDATE SET label_vi = EXCLUDED.label_vi, unit = EXCLUDED.unit, is_derived = EXCLUDED.is_derived;

-- Cần đối chiếu mức độ với shared/schema.py của backend.
INSERT INTO data_quality_rules (code, severity, description_vi) VALUES
  ('MISSING_FIELD',          'INVALID', 'Thiếu trường bắt buộc'),
  ('WRONG_TYPE',             'INVALID', 'Sai kiểu dữ liệu'),
  ('PHYSICAL_LIMIT',         'INVALID', 'Vượt giới hạn vật lý'),
  ('TEMP_RELATION',          'INVALID', 'Vi phạm quan hệ nhiệt độ quy trình / nhiệt độ khí'),
  ('STUCK_VALUE',            'SUSPECT', 'Giá trị đứng yên qua nhiều bản ghi liên tiếp'),
  ('OUT_OF_TRAINING_DOMAIN', 'SUSPECT', 'Nằm ngoài miền dữ liệu huấn luyện'),
  ('CLOCK_SKEW',             'SUSPECT', 'Giờ thiết bị lệch nhiều so với giờ nhận')
ON CONFLICT (code) DO UPDATE SET severity = EXCLUDED.severity, description_vi = EXCLUDED.description_vi;

-- Hạn ACK 30 s theo hình vòng đời cảnh báo; các loại khác tạm dùng cùng giá trị.
INSERT INTO alert_kinds (code, name_vi, ack_sla_seconds) VALUES
  ('FAILURE_RISK',    'Nguy cơ hỏng',       30),
  ('DATA_QUALITY',    'Chất lượng dữ liệu', 30),
  ('CONNECTION_LOST', 'Mất kết nối',        30),
  ('SYSTEM_ERROR',    'Lỗi hệ thống',       30)
ON CONFLICT (code) DO UPDATE SET name_vi = EXCLUDED.name_vi, ack_sla_seconds = EXCLUDED.ack_sla_seconds;

INSERT INTO alert_statuses (code, name_vi, is_terminal, sort_order) VALUES
  ('OPEN',         'Mới',           false, 1),
  ('ESCALATED',    'Đã chuyển cấp', false, 2),
  ('ACKNOWLEDGED', 'Đã tiếp nhận',  false, 3),
  ('IN_PROGRESS',  'Đang xử lý',    false, 4),
  ('RESOLVED',     'Đã đóng',       true,  5),
  ('FALSE_ALARM',  'Cảnh báo sai',  true,  6)
ON CONFLICT (code) DO UPDATE SET name_vi = EXCLUDED.name_vi, is_terminal = EXCLUDED.is_terminal,
                                 sort_order = EXCLUDED.sort_order;

-- Vòng đời 6 trạng thái (hình 5 của báo cáo). Hệ thống chỉ tự động chuyển cấp.
INSERT INTO alert_status_transitions (from_status, to_status, actor_kind) VALUES
  ('OPEN',         'ACKNOWLEDGED', 'USER'),
  ('OPEN',         'ESCALATED',    'SYSTEM'),
  ('OPEN',         'ESCALATED',    'USER'),
  ('ESCALATED',    'ACKNOWLEDGED', 'USER'),
  ('ESCALATED',    'RESOLVED',     'USER'),
  ('ESCALATED',    'FALSE_ALARM',  'USER'),
  ('ACKNOWLEDGED', 'IN_PROGRESS',  'USER'),
  ('ACKNOWLEDGED', 'RESOLVED',     'USER'),
  ('ACKNOWLEDGED', 'FALSE_ALARM',  'USER'),
  ('IN_PROGRESS',  'RESOLVED',     'USER'),
  ('IN_PROGRESS',  'FALSE_ALARM',  'USER')
ON CONFLICT DO NOTHING;

-- Ma trận 3.8: ACK/xử lý/đóng = KTV + trưởng ca; phân công, chuyển cấp, đóng thay = trưởng ca.
INSERT INTO alert_transition_roles (from_status, to_status, role_code) VALUES
  ('OPEN',         'ACKNOWLEDGED', 'technician'),
  ('OPEN',         'ACKNOWLEDGED', 'shift_lead'),
  ('OPEN',         'ESCALATED',    'shift_lead'),
  ('ESCALATED',    'ACKNOWLEDGED', 'shift_lead'),
  ('ESCALATED',    'RESOLVED',     'shift_lead'),
  ('ESCALATED',    'FALSE_ALARM',  'shift_lead'),
  ('ACKNOWLEDGED', 'IN_PROGRESS',  'technician'),
  ('ACKNOWLEDGED', 'IN_PROGRESS',  'shift_lead'),
  ('ACKNOWLEDGED', 'RESOLVED',     'technician'),
  ('ACKNOWLEDGED', 'RESOLVED',     'shift_lead'),
  ('ACKNOWLEDGED', 'FALSE_ALARM',  'technician'),
  ('ACKNOWLEDGED', 'FALSE_ALARM',  'shift_lead'),
  ('IN_PROGRESS',  'RESOLVED',     'technician'),
  ('IN_PROGRESS',  'RESOLVED',     'shift_lead'),
  ('IN_PROGRESS',  'FALSE_ALARM',  'technician'),
  ('IN_PROGRESS',  'FALSE_ALARM',  'shift_lead')
ON CONFLICT DO NOTHING;

-- V006: kỹ năng và chứng chỉ. is_safety_cert = chứng chỉ an toàn; thiếu/hết hạn => chặn giao và tiếp nhận (D2).
INSERT INTO skills (code, name, failure_type_code, is_safety_cert, validity_months) VALUES
  ('LOTO',        'Khoá thẻ cô lập năng lượng (LOTO)', NULL,  true,  12),
  ('ELEC-SAFE',   'An toàn điện',                      NULL,  true,  24),
  ('TOOL-CHANGE', 'Thay và cân chỉnh dao cụ',          'TWF', false, NULL),
  ('COOLING',     'Hệ thống làm mát, tản nhiệt',       'HDF', false, NULL),
  ('DRIVE',       'Truyền động và công suất trục chính','PWF', false, NULL),
  ('SPINDLE',     'Trục chính và tải cắt',             'OSF', false, NULL)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, failure_type_code = EXCLUDED.failure_type_code,
  is_safety_cert = EXCLUDED.is_safety_cert, validity_months = EXCLUDED.validity_months;

-- V006: mẫu ca trực của nhân sự, khớp giờ vận hành trong demo (shift_schedules).
INSERT INTO shift_definitions (code, name, start_time, end_time) VALUES
  ('CA1', 'Ca 1', '06:00', '14:00'),
  ('CA2', 'Ca 2', '14:00', '22:00'),
  ('CA3', 'Ca 3 (đêm)', '22:00', '06:00')
ON CONFLICT (code) DO NOTHING;

COMMIT;
