-- =============================================================================
-- MaintAI — kiểm thử phân hệ quản lý (V005–V007). Chạy bằng superuser sau migrations + seed:
--   psql -v ON_ERROR_STOP=1 -f db/tests/test_management.sql
-- Một transaction, ROLLBACK ở cuối: không để lại dữ liệu.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
SET client_min_messages = notice;
\o /dev/null
BEGIN;

CREATE SCHEMA test_util;
GRANT USAGE ON SCHEMA test_util TO PUBLIC;
CREATE TABLE test_util.results (label text, passed boolean);
GRANT INSERT ON test_util.results TO PUBLIC;

CREATE FUNCTION test_util.expect_error(p_sql text, p_state text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = p_state THEN
      INSERT INTO test_util.results VALUES (p_label, true);
      RAISE NOTICE 'PASS  %', p_label;
      RETURN;
    END IF;
    RAISE EXCEPTION 'FAIL  %: chờ SQLSTATE %, nhận % (%)', p_label, p_state, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL  %: chờ lỗi % nhưng câu lệnh chạy thành công', p_label, p_state;
END $$;

CREATE FUNCTION test_util.ok(p_cond boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL  %', p_label;
  END IF;
  INSERT INTO test_util.results VALUES (p_label, true);
  RAISE NOTICE 'PASS  %', p_label;
END $$;

-- Giao đích danh rồi kiểm tra chứng chỉ ngay (trigger trì hoãn => SET CONSTRAINTS IMMEDIATE).
CREATE FUNCTION test_util.named_work_order(p_machine bigint, p_area smallint, p_assignee bigint, p_creator bigint,
                                           p_skill text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO work_orders (origin, machine_id, assigned_area_id, assignee_user_id, title, created_by)
  VALUES ('MANUAL', p_machine, p_area, p_assignee, 'Kiểm tra chứng chỉ', p_creator) RETURNING id INTO v_id;
  INSERT INTO work_order_required_skills (work_order_id, skill_code) VALUES (v_id, p_skill);
  SET CONSTRAINTS work_orders_qualified, work_order_required_skills_qualified IMMEDIATE;
  RETURN v_id;
END $$;
GRANT EXECUTE ON FUNCTION test_util.named_work_order(bigint, smallint, bigint, bigint, text) TO PUBLIC;

-- ---------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------
SELECT id AS m4 FROM machines WHERE code = 'CNCA0004' \gset
SELECT id AS area_a FROM areas WHERE code = 'A' \gset
SELECT id AS area_b FROM areas WHERE code = 'B' \gset
SELECT id AS u_ktv FROM users WHERE username = 'ktv.an' \gset
SELECT id AS u_binh FROM users WHERE username = 'ktv.binh' \gset
SELECT id AS u_duc FROM users WHERE username = 'ktv.duc' \gset
SELECT id AS u_lead FROM users WHERE username = 'truongca.a' \gset
SELECT id AS u_admin FROM users WHERE username = 'admin' \gset
SELECT id AS ca1 FROM shift_definitions WHERE code = 'CA1' \gset
SELECT id AS ca3 FROM shift_definitions WHERE code = 'CA3' \gset
SELECT id AS pm1 FROM pm_plans ORDER BY id LIMIT 1 \gset

-- ===========================================================================
-- Seed
-- ===========================================================================
SELECT test_util.ok((SELECT count(*) = 47 FROM machines WHERE name IS NOT NULL AND serial_no IS NOT NULL),
                    'seed: 47 máy có hồ sơ (tên, serial)');
SELECT test_util.ok((SELECT count(*) >= 6 FROM skills WHERE retired_at IS NULL), 'seed: danh mục kỹ năng');
SELECT test_util.ok((SELECT expires_on < current_date FROM user_skills WHERE user_id = :u_duc AND skill_code = 'LOTO'),
                    'seed: LOTO của ktv.duc đã hết hạn (dữ liệu demo cho D2)');
SELECT test_util.ok((SELECT count(*) > 0 FROM shifts) AND (SELECT count(*) > 0 FROM shift_members),
                    'seed: có lịch ca và người trực');
SELECT test_util.ok(NOT EXISTS (SELECT 1 FROM shift_members sm JOIN shifts s ON s.id = sm.shift_id
                                JOIN user_absences a ON a.user_id = sm.user_id
                                 AND s.work_date BETWEEN a.starts_on AND a.ends_on),
                    'seed: không xếp ca cho người đang nghỉ');

-- ===========================================================================
-- V005 — máy, lệnh công việc, lịch sử
-- ===========================================================================
SET ROLE maintai_api;
UPDATE machines SET criticality = 'A', manufacturer = 'Haas' WHERE id = :m4;
SELECT test_util.ok(true, 'api sửa được hồ sơ máy');
SELECT test_util.expect_error(format($q$UPDATE machines SET criticality = 'X' WHERE id = %s$q$, :m4),
  '23514', 'độ quan trọng chỉ nhận A/B/C');
SELECT test_util.expect_error(format($q$UPDATE machines SET status = 'NORMAL' WHERE id = %s$q$, :m4),
  '42501', 'api vẫn không sửa trực tiếp trạng thái máy');

SELECT set_config('maintai.actor_user_id', :'u_lead', true), set_config('maintai.note', 'Tạo thủ công', true);
INSERT INTO work_orders (origin, machine_id, assigned_area_id, title, priority, due_at, created_by)
VALUES ('MANUAL', :m4, :area_a, 'Vệ sinh bể dung dịch', 1, now() + interval '1 day', :u_lead)
RETURNING id AS wo_m \gset
SELECT test_util.ok((SELECT event_type = 'CREATED' AND actor_kind = 'USER' AND actor_user_id = :u_lead
                            AND note = 'Tạo thủ công' AND to_status = 'PENDING_ACCEPT'
                     FROM work_order_events WHERE work_order_id = :wo_m),
                    'trigger ghi sự kiện CREATED kèm người thực hiện');

SELECT set_config('maintai.actor_user_id', :'u_lead', true), set_config('maintai.note', '', true);
UPDATE work_orders SET assignee_user_id = :u_ktv WHERE id = :wo_m;
SELECT set_config('maintai.actor_user_id', :'u_ktv', true);
UPDATE work_orders SET status = 'IN_PROGRESS', accepted_at = now() WHERE id = :wo_m;
UPDATE work_orders SET title = 'Vệ sinh bể dung dịch làm mát' WHERE id = :wo_m;
SELECT test_util.ok((SELECT array_agg(event_type ORDER BY id) = ARRAY['CREATED', 'ASSIGNED', 'STATUS']
                     FROM work_order_events WHERE work_order_id = :wo_m),
                    'giao đích danh và tiếp nhận có sự kiện; sửa tiêu đề thì không');
SELECT test_util.ok((SELECT actor_user_id = :u_ktv AND from_status = 'PENDING_ACCEPT' AND to_status = 'IN_PROGRESS'
                     FROM work_order_events WHERE work_order_id = :wo_m AND event_type = 'STATUS'),
                    'sự kiện tiếp nhận ghi đúng người và trạng thái');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_order_events (work_order_id, event_type, to_status, assigned_area_id, actor_kind)
  VALUES (%s, 'STATUS', 'DONE', %s, 'SYSTEM')$q$, :wo_m, :area_a),
  '42501', 'api không ghi trực tiếp được work_order_events');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_orders (origin, machine_id, assigned_area_id, title, priority, created_by)
  VALUES ('MANUAL', %s, %s, 'x', 4, %s)$q$, :m4, :area_a, :u_lead),
  '23514', 'ưu tiên chỉ 1–3');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_orders (origin, pm_plan_id, machine_id, assigned_area_id, title)
  VALUES ('PM', %s, %s, %s, 'PM thiếu ngày đến hạn')$q$, :pm1, :m4, :area_a),
  '23514', 'lệnh PM bắt buộc có pm_due_on');

SELECT set_config('maintai.actor_user_id', '', true);
INSERT INTO work_orders (origin, pm_plan_id, pm_due_on, machine_id, assigned_area_id, title)
VALUES ('PM', :pm1, date '2031-01-06', :m4, :area_a, 'PM kỳ 1') RETURNING id AS wo_pm \gset
SELECT test_util.ok((SELECT actor_kind = 'SYSTEM' FROM work_order_events WHERE work_order_id = :wo_pm),
                    'lệnh PM do hệ thống sinh ghi actor SYSTEM');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_orders (origin, pm_plan_id, pm_due_on, machine_id, assigned_area_id, title)
  VALUES ('PM', %s, date '2031-01-06', %s, %s, 'PM trùng kỳ')$q$, :pm1, :m4, :area_a),
  '23505', 'không sinh trùng lệnh PM cho cùng một kỳ');
SELECT test_util.ok((SELECT next_due_on = date '2031-01-06' + interval_days AND has_open_work_order
                     FROM v_pm_due WHERE pm_plan_id = :pm1),
                    'v_pm_due: hạn kế tiếp = kỳ gần nhất + chu kỳ, biết còn lệnh mở');
RESET ROLE;

SELECT test_util.expect_error(format($q$UPDATE work_order_events SET note = 'sửa' WHERE work_order_id = %s$q$, :wo_m),
  'MA405', 'work_order_events chỉ ghi thêm');
SELECT test_util.expect_error($q$TRUNCATE work_order_events$q$, 'MA405', 'work_order_events không TRUNCATE được');

-- ===========================================================================
-- V006 — chứng chỉ (D2: chặn cứng)
-- ===========================================================================
SET ROLE maintai_api;
SELECT test_util.expect_error(format($q$SELECT test_util.named_work_order(%s, %s::smallint, %s, %s, 'LOTO')$q$,
                                     :m4, :area_a, :u_duc, :u_lead),
  'MA423', 'D2: giao đích danh cho người có LOTO hết hạn bị chặn');
SELECT test_util.named_work_order(:m4, :area_a::smallint, :u_ktv, :u_lead, 'LOTO') AS wo_ok \gset
SELECT test_util.ok(:wo_ok > 0, 'giao đích danh cho người có LOTO còn hạn');
SELECT test_util.ok(fn_user_missing_skills(:u_duc, :wo_ok) = ARRAY['Khoá thẻ cô lập năng lượng (LOTO)'],
                    'fn_user_missing_skills liệt kê chứng chỉ còn thiếu');

-- Giao theo khu (chưa có người) thì được; người hết hạn bấm tiếp nhận thì bị chặn.
INSERT INTO work_orders (origin, machine_id, assigned_area_id, title, created_by)
VALUES ('MANUAL', :m4, :area_a, 'Giao theo khu', :u_lead) RETURNING id AS wo_area \gset
INSERT INTO work_order_required_skills VALUES (:wo_area, 'LOTO');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_util.ok(true, 'giao theo khu không cần chọn người');
SELECT test_util.expect_error(format($q$
  UPDATE work_orders SET status = 'IN_PROGRESS', assignee_user_id = %s, accepted_at = now() WHERE id = %s$q$, :u_duc, :wo_area),
  'MA423', 'D2: người có LOTO hết hạn không tiếp nhận được');
UPDATE work_orders SET status = 'IN_PROGRESS', assignee_user_id = :u_binh, accepted_at = now() WHERE id = :wo_area;
SELECT test_util.ok(true, 'người có LOTO còn hạn tiếp nhận được');

-- ===========================================================================
-- V006 — ghi users chỉ qua hàm
-- ===========================================================================
SELECT test_util.expect_error(format($q$UPDATE users SET full_name = 'x' WHERE id = %s$q$, :u_ktv),
  '42501', 'api vẫn không ghi trực tiếp được users');
SELECT test_util.expect_error(format($q$
  SELECT fn_user_save(%s, NULL, 'ktv.moi', 'KTV mới', 'technician', %s::smallint, '+84900000099', NULL, 'NV-9001', NULL, NULL, NULL)$q$,
  :u_lead, :area_a),
  'MA403', 'chỉ admin được tạo tài khoản');
SELECT fn_user_save(:u_admin, NULL, 'ktv.moi', 'KTV mới', 'technician', :area_a::smallint, '+84900000099', NULL,
                    'NV-9001', 'ktv.moi@example.com', 'Kỹ thuật viên', NULL) AS u_new \gset
SELECT test_util.ok((SELECT count(*) = 1 FROM audit_log WHERE action = 'user.create' AND object_id = :'u_new'),
                    'admin tạo tài khoản qua fn_user_save, có audit');
SELECT test_util.expect_error(format($q$
  SELECT fn_user_save(%s, NULL, 'ktv.moi2', 'KTV 2', 'technician', NULL, '+84900000098', NULL, NULL, NULL, NULL, NULL)$q$, :u_admin),
  '23514', 'fn_user_save vẫn chịu CHECK: KTV bắt buộc có khu');
SELECT test_util.expect_error(format($q$
  SELECT fn_user_save(%s, %s, 'admin', 'Quản trị', 'shift_lead', %s::smallint, NULL, NULL, NULL, NULL, NULL, NULL)$q$,
  :u_admin, :u_admin, :area_a),
  'MA423', 'không tự đổi vai trò của chính mình');
SELECT test_util.expect_error(format($q$SELECT fn_user_set_active(%s, %s, false, NULL)$q$, :u_admin, :u_admin),
  'MA423', 'không tự khoá chính mình');
SELECT test_util.expect_error(format($q$SELECT fn_user_set_active(%s, %s, false, NULL)$q$, :u_admin, :u_binh),
  'MA423', 'không khoá người đang giữ công việc chưa xong');
SELECT fn_user_set_active(:u_admin, :u_new, false, NULL);
SELECT test_util.ok((SELECT disabled_at IS NOT NULL FROM users WHERE id = :u_new), 'admin khoá được tài khoản');
SELECT fn_user_set_active(:u_admin, :u_new, true, NULL);
SELECT test_util.ok((SELECT disabled_at IS NULL FROM users WHERE id = :u_new), 'admin mở khoá được tài khoản');
RESET ROLE;

SET ROLE maintai_analyst;
SELECT test_util.expect_error(format($q$SELECT fn_user_set_active(%s, %s, false, NULL)$q$, :u_admin, :u_ktv),
  '42501', 'analyst không gọi được hàm quản lý tài khoản');
SELECT test_util.ok((SELECT count(*) > 0 FROM shifts), 'analyst đọc được lịch ca');
SELECT test_util.expect_error($q$SELECT email FROM v_user_directory$q$, '42703', 'danh bạ không chứa email');
RESET ROLE;

-- ===========================================================================
-- V006 — ca trực
-- ===========================================================================
SET ROLE maintai_api;
INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by)
VALUES (:area_a, :ca1, date '2031-03-03', :u_lead) RETURNING id AS sh_a \gset
INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by)
VALUES (:area_b, :ca1, date '2031-03-03', :u_lead) RETURNING id AS sh_b \gset
INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by)
VALUES (:area_a, :ca3, date '2031-03-03', :u_lead) RETURNING id AS sh_night \gset
SELECT test_util.ok((SELECT starts_at = timestamptz '2031-03-03 06:00+07' AND ends_at = timestamptz '2031-03-03 14:00+07'
                     FROM shifts WHERE id = :sh_a),
                    'giờ ca tính từ mẫu ca theo giờ xưởng');
SELECT test_util.ok((SELECT starts_at = timestamptz '2031-03-03 22:00+07' AND ends_at = timestamptz '2031-03-04 06:00+07'
                     FROM shifts WHERE id = :sh_night),
                    'ca đêm kết thúc sáng hôm sau');
SELECT test_util.expect_error(format($q$
  INSERT INTO shifts (area_id, shift_definition_id, work_date) VALUES (%s, %s, date '2031-03-03')$q$, :area_a, :ca1),
  '23505', 'một khu không có hai ca cùng mẫu trong một ngày');

INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES
  (:sh_a, :u_lead, 'LEAD'), (:sh_a, :u_ktv, 'TECH'), (:sh_a, :u_binh, 'TECH');
SELECT test_util.ok((SELECT period = tstzrange(timestamptz '2031-03-03 06:00+07', timestamptz '2031-03-03 14:00+07')
                     FROM shift_members WHERE shift_id = :sh_a AND user_id = :u_ktv),
                    'thời gian trực của thành viên lấy từ ca');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (%s, %s, 'TECH')$q$, :sh_b, :u_ktv),
  '23P01', 'một người không trực hai ca chồng giờ');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (%s, %s, 'LEAD')$q$, :sh_b, :u_duc),
  'MA423', 'KTV không làm trưởng ca được');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (%s, %s, 'TECH')$q$, :sh_b, :u_lead),
  'MA423', 'trưởng ca không xếp vào vị trí KTV');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (%s, %s, 'LEAD')$q$, :sh_a, :u_admin),
  '23505', 'mỗi ca tối đa một trưởng ca');
SELECT test_util.ok((SELECT count(*) = 3 FROM fn_on_duty(:area_a::smallint, timestamptz '2031-03-03 08:00+07')),
                    'fn_on_duty: đủ người đang trực');
SELECT test_util.ok((SELECT count(*) = 0 FROM fn_on_duty(:area_a::smallint, timestamptz '2031-03-03 14:00+07')),
                    'fn_on_duty: hết giờ ca thì không còn trực');

INSERT INTO shift_handovers (shift_id, handed_by, note, open_items)
VALUES (:sh_a, :u_lead, 'Bàn giao: CNCA0004 đang chờ phụ tùng', '[{"type":"work_order","id":"CV-0001"}]');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_handovers (shift_id, handed_by, note) VALUES (%s, %s, 'lần 2')$q$, :sh_a, :u_lead),
  '23505', 'mỗi ca bàn giao một lần');
SELECT test_util.expect_error(format($q$UPDATE shifts SET work_date = work_date + 1 WHERE id = %s$q$, :sh_a),
  '42501', 'api không sửa được ngày của ca');
SELECT test_util.expect_error(format($q$UPDATE shift_definitions SET start_time = '07:00' WHERE id = %s$q$, :ca1),
  '42501', 'giờ của mẫu ca không sửa được');
RESET ROLE;
SELECT test_util.expect_error($q$DELETE FROM shift_handovers$q$, 'MA405', 'shift_handovers chỉ ghi thêm');

-- ===========================================================================
-- V007 — nghỉ phép, giờ công
-- ===========================================================================
SET ROLE maintai_api;
INSERT INTO user_absences (user_id, starts_on, ends_on, reason, created_by)
VALUES (:u_binh, date '2031-03-03', date '2031-03-04', 'SICK', :u_lead);
SELECT test_util.ok((SELECT count(*) = 2 FROM fn_on_duty(:area_a::smallint, timestamptz '2031-03-03 08:00+07')),
                    'fn_on_duty bỏ người đang nghỉ');
SELECT test_util.expect_error(format($q$
  INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (%s, %s, 'TECH')$q$, :sh_night, :u_binh),
  'MA423', 'không xếp ca trong ngày nghỉ');
SELECT test_util.expect_error(format($q$
  INSERT INTO user_absences (user_id, starts_on, ends_on, reason, created_by)
  VALUES (%s, date '2031-03-04', date '2031-03-06', 'LEAVE', %s)$q$, :u_binh, :u_lead),
  '23P01', 'hai lần nghỉ của một người không chồng ngày');

INSERT INTO work_order_labor (work_order_id, user_id, started_at, ended_at, created_by)
VALUES (:wo_area, :u_binh, now() - interval '2 hours', now() - interval '30 minutes', :u_binh);
SELECT test_util.ok(true, 'ghi giờ công');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_order_labor (work_order_id, user_id, started_at, ended_at, created_by)
  VALUES (%s, %s, now() - interval '1 hour', now() - interval '2 hours', %s)$q$, :wo_area, :u_binh, :u_binh),
  '23514', 'giờ kết thúc phải sau giờ bắt đầu');
SELECT test_util.expect_error(format($q$
  INSERT INTO work_order_labor (work_order_id, user_id, started_at, ended_at, created_by)
  VALUES (%s, %s, now() + interval '1 hour', now() + interval '2 hours', %s)$q$, :wo_area, :u_binh, :u_binh),
  '23514', 'không ghi giờ công cho tương lai');
RESET ROLE;
SELECT test_util.expect_error($q$DELETE FROM work_order_labor$q$, 'MA405', 'work_order_labor chỉ ghi thêm');

\o
SELECT count(*) AS tests_passed FROM test_util.results;
ROLLBACK;
