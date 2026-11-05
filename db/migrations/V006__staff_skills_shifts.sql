-- =============================================================================
-- MaintAI — V006: phân hệ quản lý, giai đoạn 2 (docs/thiet-ke-phan-he-quan-ly.md)
--   * Nhân viên: mã NV, email, chức danh. users VẪN không cấp quyền ghi cho api:
--     mọi ghi đi qua fn_user_save / fn_user_set_active (SECURITY DEFINER, tự kiểm tra admin).
--   * Kỹ năng & chứng chỉ; chứng chỉ bắt buộc theo mẫu checklist và theo lệnh công việc.
--     Quyết định D2: thiếu / hết hạn chứng chỉ => CHẶN CỨNG giao đích danh và tiếp nhận (trigger trì hoãn).
--   * Ca trực của nhân sự (khác shift_schedules = giờ máy vận hành), bàn giao ca, fn_on_duty.
-- Mã lỗi mới MA423: vi phạm quy tắc nghiệp vụ. Thông điệp do hàm soạn (tiếng Việt, không lộ tên bảng),
-- backend trả nguyên cho client.
-- =============================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- EXCLUDE (user_id WITH =, period WITH &&)

-- -----------------------------------------------------------------------------
-- 1. Thông tin nhân viên
-- -----------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN employee_code  text UNIQUE CHECK (employee_code ~ '^[A-Z0-9-]{2,20}$'),
  ADD COLUMN email          text CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  ADD COLUMN job_title      text CHECK (job_title IS NULL OR btrim(job_title) <> '');
CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE email IS NOT NULL;

-- Danh bạ (analyst, api): thêm cột ở cuối, vẫn không có SĐT, email, hash hay mã giả danh.
CREATE OR REPLACE VIEW v_user_directory AS
SELECT id, full_name, role_code, home_area_id, disabled_at IS NULL AS is_active, employee_code, job_title FROM users;

-- -----------------------------------------------------------------------------
-- 2. Kỹ năng và chứng chỉ
-- -----------------------------------------------------------------------------
CREATE TABLE skills (
  code               text PRIMARY KEY CHECK (code ~ '^[A-Z0-9_-]{2,20}$'),
  name               text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  failure_type_code  text REFERENCES failure_types,       -- gợi ý người hợp với loại hỏng
  is_safety_cert     boolean NOT NULL DEFAULT false,      -- chứng chỉ an toàn (LOTO, an toàn điện...)
  validity_months    smallint CHECK (validity_months > 0),-- gợi ý hạn khi cấp; NULL = không hết hạn
  retired_at         timestamptz
);

CREATE TABLE user_skills (
  user_id       bigint NOT NULL REFERENCES users,
  skill_code    text NOT NULL REFERENCES skills,
  certified_on  date NOT NULL,
  expires_on    date,                                     -- NULL = không hết hạn
  granted_by    bigint REFERENCES users,
  granted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, skill_code),
  CHECK (expires_on IS NULL OR expires_on >= certified_on)
);

-- Chứng chỉ bắt buộc theo mẫu checklist (vd. CHK-POWER cần LOTO + an toàn điện).
CREATE TABLE checklist_template_skills (
  template_id  integer NOT NULL REFERENCES checklist_templates,
  skill_code   text NOT NULL REFERENCES skills,
  PRIMARY KEY (template_id, skill_code)
);

-- Ảnh chụp yêu cầu của lệnh lúc tạo (mẫu có thể đổi sau, lệnh đã giao giữ nguyên yêu cầu).
CREATE TABLE work_order_required_skills (
  work_order_id  bigint NOT NULL REFERENCES work_orders,
  skill_code     text NOT NULL REFERENCES skills,
  PRIMARY KEY (work_order_id, skill_code)
);

-- Tên các chứng chỉ bắt buộc mà người dùng còn thiếu hoặc đã hết hạn (hôm nay theo giờ xưởng).
CREATE FUNCTION fn_user_missing_skills(p_user_id bigint, p_work_order_id bigint) RETURNS text[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(s.name ORDER BY s.name), '{}')
  FROM work_order_required_skills r
  JOIN skills s ON s.code = r.skill_code
  WHERE r.work_order_id = p_work_order_id
    AND NOT EXISTS (
      SELECT 1 FROM user_skills us
      WHERE us.user_id = p_user_id AND us.skill_code = r.skill_code
        AND (us.expires_on IS NULL OR us.expires_on >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))
$$;

-- D2 — chặn cứng. Trigger trì hoãn tới cuối transaction vì yêu cầu (work_order_required_skills)
-- được ghi SAU dòng work_orders trong cùng transaction. Backend gọi SET CONSTRAINTS ... IMMEDIATE
-- trước khi commit để lỗi về đúng câu lệnh.
CREATE FUNCTION fn_work_order_check_qualified() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  w          work_orders;
  v_missing  text[];
  v_name     text;
BEGIN
  -- IF thay vì CASE: PL/pgSQL phân giải mọi trường NEW trong một biểu thức, kể cả nhánh không chạy.
  IF TG_TABLE_NAME = 'work_orders' THEN
    SELECT * INTO w FROM work_orders WHERE id = NEW.id;
  ELSE
    SELECT * INTO w FROM work_orders WHERE id = NEW.work_order_id;
  END IF;
  IF w.assignee_user_id IS NULL OR w.status NOT IN ('PENDING_ACCEPT', 'IN_PROGRESS') THEN
    RETURN NULL;
  END IF;
  v_missing := fn_user_missing_skills(w.assignee_user_id, w.id);
  IF cardinality(v_missing) > 0 THEN
    SELECT full_name INTO v_name FROM users WHERE id = w.assignee_user_id;
    RAISE EXCEPTION '% chưa có hoặc đã hết hạn chứng chỉ: %. Không thể giao hoặc tiếp nhận công việc %.',
      v_name, array_to_string(v_missing, ', '), w.code USING ERRCODE = 'MA423';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER work_orders_qualified
  AFTER INSERT OR UPDATE OF assignee_user_id, status ON work_orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_work_order_check_qualified();
CREATE CONSTRAINT TRIGGER work_order_required_skills_qualified
  AFTER INSERT ON work_order_required_skills
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_work_order_check_qualified();

-- -----------------------------------------------------------------------------
-- 3. Ghi bảng users chỉ qua hàm (api không có INSERT/UPDATE trên users)
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_require_admin(p_actor bigint) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor AND role_code = 'admin' AND disabled_at IS NULL) THEN
    RAISE EXCEPTION 'Chỉ quản trị hệ thống được quản lý tài khoản' USING ERRCODE = 'MA403';
  END IF;
END $$;

-- p_id NULL = tạo mới. p_password_hash NULL khi sửa = giữ mật khẩu cũ (hash do backend tính, PBKDF2).
CREATE FUNCTION fn_user_save(
  p_actor          bigint,
  p_id             bigint,
  p_username       text,
  p_full_name      text,
  p_role           text,
  p_home_area_id   smallint,
  p_phone          text,
  p_password_hash  text,
  p_employee_code  text,
  p_email          text,
  p_job_title      text,
  p_trace_id       uuid
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id    bigint;
  v_old   users;
BEGIN
  PERFORM fn_require_admin(p_actor);
  IF p_id IS NULL THEN
    INSERT INTO users (username, full_name, role_code, home_area_id, phone_e164, password_hash,
                       employee_code, email, job_title)
    VALUES (p_username, p_full_name, p_role, p_home_area_id, p_phone, p_password_hash,
            p_employee_code, p_email, p_job_title)
    RETURNING id INTO v_id;
    INSERT INTO audit_log (actor_kind, actor_user_id, action, object_type, object_id, trace_id, details)
    VALUES ('USER', p_actor, 'user.create', 'user', v_id::text, p_trace_id,
            jsonb_build_object('username', p_username, 'role', p_role, 'area', p_home_area_id));
    RETURN v_id;
  END IF;

  SELECT * INTO v_old FROM users WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Người dùng % không tồn tại', p_id USING ERRCODE = 'no_data_found';
  END IF;
  IF p_id = p_actor AND p_role <> v_old.role_code THEN
    RAISE EXCEPTION 'Không thể tự đổi vai trò của chính mình.' USING ERRCODE = 'MA423';
  END IF;
  IF v_old.role_code = 'technician' AND p_role <> 'technician' AND EXISTS (
      SELECT 1 FROM work_orders WHERE assignee_user_id = p_id AND status IN ('PENDING_ACCEPT', 'IN_PROGRESS')) THEN
    RAISE EXCEPTION '% đang giữ công việc chưa xong. Hãy giao lại trước khi đổi vai trò.', v_old.full_name
      USING ERRCODE = 'MA423';
  END IF;

  UPDATE users
     SET username = p_username, full_name = p_full_name, role_code = p_role, home_area_id = p_home_area_id,
         phone_e164 = p_phone, password_hash = coalesce(p_password_hash, password_hash),
         employee_code = p_employee_code, email = p_email, job_title = p_job_title
   WHERE id = p_id;
  INSERT INTO audit_log (actor_kind, actor_user_id, action, object_type, object_id, trace_id, details)
  VALUES ('USER', p_actor, 'user.update', 'user', p_id::text, p_trace_id,
          jsonb_build_object('role', jsonb_build_array(v_old.role_code, p_role),
                             'area', jsonb_build_array(v_old.home_area_id, p_home_area_id),
                             'password_changed', p_password_hash IS NOT NULL));
  RETURN p_id;
END $$;

-- Khoá / mở khoá. Khi khoá: gỡ khỏi các ca chưa bắt đầu.
CREATE FUNCTION fn_user_set_active(p_actor bigint, p_id bigint, p_active boolean, p_trace_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u        users;
  v_codes  text;
BEGIN
  PERFORM fn_require_admin(p_actor);
  SELECT * INTO u FROM users WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Người dùng % không tồn tại', p_id USING ERRCODE = 'no_data_found';
  END IF;
  IF p_active = (u.disabled_at IS NULL) THEN
    RETURN;   -- idempotent
  END IF;

  IF NOT p_active THEN
    IF p_id = p_actor THEN
      RAISE EXCEPTION 'Không thể tự khoá tài khoản của chính mình.' USING ERRCODE = 'MA423';
    END IF;
    IF u.role_code = 'admin' AND (SELECT count(*) FROM users WHERE role_code = 'admin' AND disabled_at IS NULL) <= 1 THEN
      RAISE EXCEPTION 'Không thể khoá quản trị viên cuối cùng.' USING ERRCODE = 'MA423';
    END IF;
    SELECT string_agg(code, ', ' ORDER BY id) INTO v_codes FROM work_orders
    WHERE assignee_user_id = p_id AND status IN ('PENDING_ACCEPT', 'IN_PROGRESS');
    IF v_codes IS NOT NULL THEN
      RAISE EXCEPTION '% đang giữ công việc %. Hãy giao lại trước khi khoá tài khoản.', u.full_name, v_codes
        USING ERRCODE = 'MA423';
    END IF;
    DELETE FROM shift_members sm USING shifts s
    WHERE sm.shift_id = s.id AND sm.user_id = p_id AND s.starts_at > now();
  END IF;

  UPDATE users SET disabled_at = CASE WHEN p_active THEN NULL ELSE now() END WHERE id = p_id;
  INSERT INTO audit_log (actor_kind, actor_user_id, action, object_type, object_id, trace_id, details)
  VALUES ('USER', p_actor, CASE WHEN p_active THEN 'user.enable' ELSE 'user.disable' END, 'user', p_id::text,
          p_trace_id, '{}');
END $$;

-- -----------------------------------------------------------------------------
-- 4. Ca trực của nhân sự
-- -----------------------------------------------------------------------------
CREATE TABLE shift_definitions (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{2,8}$'),
  name        text NOT NULL CHECK (btrim(name) <> ''),
  start_time  time NOT NULL,
  end_time    time NOT NULL CHECK (end_time <> start_time),   -- end < start = ca qua đêm
  retired_at  timestamptz
  -- Giờ không sửa được (api chỉ có UPDATE name, retired_at): ca đã xếp không bị lệch giờ.
);

CREATE TABLE shifts (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  area_id              smallint NOT NULL REFERENCES areas,
  shift_definition_id  smallint NOT NULL REFERENCES shift_definitions,
  work_date            date NOT NULL,
  -- [DENORM] = work_date + giờ của shift_definitions (giờ xưởng). Trigger tính, không nhận giá trị từ client.
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  created_by           bigint REFERENCES users,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (area_id, work_date, shift_definition_id),
  CHECK (ends_at > starts_at)
);
CREATE INDEX shifts_area_time ON shifts (area_id, starts_at, ends_at);

CREATE FUNCTION fn_shift_set_period() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d shift_definitions;
BEGIN
  SELECT * INTO d FROM shift_definitions WHERE id = NEW.shift_definition_id;
  IF NEW.work_date IS NULL OR d.id IS NULL THEN
    RETURN NEW;   -- để NOT NULL / FK báo lỗi chuẩn
  END IF;
  NEW.starts_at := (NEW.work_date + d.start_time) AT TIME ZONE 'Asia/Ho_Chi_Minh';
  NEW.ends_at := (NEW.work_date + d.end_time + CASE WHEN d.end_time < d.start_time THEN interval '1 day' ELSE interval '0' END)
                 AT TIME ZONE 'Asia/Ho_Chi_Minh';
  RETURN NEW;
END $$;
CREATE TRIGGER shifts_set_period BEFORE INSERT OR UPDATE ON shifts
  FOR EACH ROW EXECUTE FUNCTION fn_shift_set_period();

CREATE TABLE shift_members (
  shift_id       bigint NOT NULL REFERENCES shifts ON DELETE CASCADE,   -- ca là kế hoạch; xoá ca chưa diễn ra xoá luôn người
  user_id        bigint NOT NULL REFERENCES users,
  role_in_shift  text NOT NULL CHECK (role_in_shift IN ('LEAD', 'TECH')),
  period         tstzrange NOT NULL,   -- [DENORM] = [shifts.starts_at, shifts.ends_at), trigger tính
  PRIMARY KEY (shift_id, user_id),
  EXCLUDE USING gist (user_id WITH =, period WITH &&)   -- một người không trực hai ca chồng giờ
);
CREATE UNIQUE INDEX shift_members_one_lead ON shift_members (shift_id) WHERE role_in_shift = 'LEAD';
CREATE INDEX shift_members_user ON shift_members (user_id);

CREATE FUNCTION fn_shift_member_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  s  shifts;
  u  users;
BEGIN
  SELECT * INTO s FROM shifts WHERE id = NEW.shift_id;
  SELECT * INTO u FROM users WHERE id = NEW.user_id;
  IF s.id IS NULL OR u.id IS NULL THEN
    RETURN NEW;   -- FK báo lỗi chuẩn
  END IF;
  NEW.period := tstzrange(s.starts_at, s.ends_at, '[)');
  IF u.disabled_at IS NOT NULL THEN
    RAISE EXCEPTION '% đã bị khoá, không xếp ca được.', u.full_name USING ERRCODE = 'MA423';
  END IF;
  IF NEW.role_in_shift = 'LEAD' AND u.role_code NOT IN ('shift_lead', 'admin') THEN
    RAISE EXCEPTION '% không phải trưởng ca.', u.full_name USING ERRCODE = 'MA423';
  END IF;
  IF NEW.role_in_shift = 'TECH' AND u.role_code <> 'technician' THEN
    RAISE EXCEPTION '% không phải kỹ thuật viên.', u.full_name USING ERRCODE = 'MA423';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shift_members_check BEFORE INSERT OR UPDATE ON shift_members
  FOR EACH ROW EXECUTE FUNCTION fn_shift_member_check();

-- Bàn giao ca: một lần cho mỗi ca, chỉ ghi thêm. open_items = ảnh chụp cảnh báo/công việc còn mở (lịch sử).
CREATE TABLE shift_handovers (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shift_id     bigint NOT NULL UNIQUE REFERENCES shifts,
  handed_by    bigint NOT NULL REFERENCES users,
  received_by  bigint REFERENCES users,
  note         text NOT NULL CHECK (btrim(note) <> ''),
  open_items   jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(open_items) = 'array'),
  trace_id     uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (received_by IS DISTINCT FROM handed_by)
);
CREATE TRIGGER shift_handovers_append_only BEFORE UPDATE OR DELETE ON shift_handovers
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER shift_handovers_no_truncate BEFORE TRUNCATE ON shift_handovers
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();

-- Ai đang trực khu p_area_id tại thời điểm p_at (người bị khoá không tính).
CREATE FUNCTION fn_on_duty(p_area_id smallint, p_at timestamptz)
RETURNS TABLE (shift_id bigint, user_id bigint, role_in_shift text)
LANGUAGE sql STABLE AS $$
  SELECT sm.shift_id, sm.user_id, sm.role_in_shift
  FROM shifts s
  JOIN shift_members sm ON sm.shift_id = s.id
  JOIN users u ON u.id = sm.user_id
  WHERE s.area_id = p_area_id AND p_at >= s.starts_at AND p_at < s.ends_at AND u.disabled_at IS NULL
$$;

-- -----------------------------------------------------------------------------
-- 5. Quyền
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION
  fn_user_missing_skills(bigint, bigint), fn_work_order_check_qualified(), fn_require_admin(bigint),
  fn_user_save(bigint, bigint, text, text, text, smallint, text, text, text, text, text, uuid),
  fn_user_set_active(bigint, bigint, boolean, uuid),
  fn_shift_set_period(), fn_shift_member_check(), fn_on_duty(smallint, timestamptz)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fn_user_missing_skills(bigint, bigint), fn_on_duty(smallint, timestamptz)
  TO maintai_api, maintai_analyst;
GRANT EXECUTE ON FUNCTION
  fn_user_save(bigint, bigint, text, text, text, smallint, text, text, text, text, text, uuid),
  fn_user_set_active(bigint, bigint, boolean, uuid)
  TO maintai_api;
-- Trigger thường (không SECURITY DEFINER) chạy với quyền người gọi: api cần EXECUTE.
GRANT EXECUTE ON FUNCTION fn_shift_set_period(), fn_shift_member_check() TO maintai_api;

GRANT SELECT ON skills, user_skills, checklist_template_skills, work_order_required_skills,
                shift_definitions, shifts, shift_members, shift_handovers
  TO maintai_api, maintai_analyst;

GRANT INSERT, UPDATE (name, failure_type_code, is_safety_cert, validity_months, retired_at) ON skills TO maintai_api;
GRANT INSERT, UPDATE (certified_on, expires_on, granted_by, granted_at), DELETE ON user_skills TO maintai_api;
GRANT INSERT, DELETE ON checklist_template_skills TO maintai_api;
GRANT INSERT ON work_order_required_skills TO maintai_api;
GRANT INSERT (code, name, start_time, end_time), UPDATE (name, retired_at) ON shift_definitions TO maintai_api;
GRANT INSERT (area_id, shift_definition_id, work_date, created_by), DELETE ON shifts TO maintai_api;
GRANT INSERT (shift_id, user_id, role_in_shift), UPDATE (role_in_shift), DELETE ON shift_members TO maintai_api;
GRANT INSERT (shift_id, handed_by, received_by, note, open_items, trace_id) ON shift_handovers TO maintai_api;

GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO maintai_api;

COMMIT;
