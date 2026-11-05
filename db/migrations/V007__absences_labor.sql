-- =============================================================================
-- MaintAI — V007: phân hệ quản lý, giai đoạn 3 (docs/thiet-ke-phan-he-quan-ly.md)
--   * Nghỉ phép: không xếp ca được trong ngày nghỉ; fn_on_duty bỏ người đang nghỉ.
--   * Giờ công theo lệnh công việc (chỉ ghi thêm).
--   * Job sinh lệnh PM nằm ở backend (PmScheduler); DB đã chống trùng bằng UNIQUE (pm_plan_id, pm_due_on) ở V005.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Nghỉ phép
-- -----------------------------------------------------------------------------
CREATE TABLE user_absences (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users,
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('LEAVE', 'SICK', 'TRAINING', 'OTHER')),
  note        text,
  created_by  bigint NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  EXCLUDE USING gist (user_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&)
);

-- Thay hàm kiểm tra thành viên ca của V006: thêm điều kiện không đang nghỉ trong ngày của ca.
CREATE OR REPLACE FUNCTION fn_shift_member_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  s  shifts;
  u  users;
BEGIN
  SELECT * INTO s FROM shifts WHERE id = NEW.shift_id;
  SELECT * INTO u FROM users WHERE id = NEW.user_id;
  IF s.id IS NULL OR u.id IS NULL THEN
    RETURN NEW;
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
  IF EXISTS (SELECT 1 FROM user_absences a
             WHERE a.user_id = NEW.user_id AND s.work_date BETWEEN a.starts_on AND a.ends_on) THEN
    RAISE EXCEPTION '% nghỉ ngày %, không xếp ca được.', u.full_name, to_char(s.work_date, 'DD/MM/YYYY')
      USING ERRCODE = 'MA423';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION fn_on_duty(p_area_id smallint, p_at timestamptz)
RETURNS TABLE (shift_id bigint, user_id bigint, role_in_shift text)
LANGUAGE sql STABLE AS $$
  SELECT sm.shift_id, sm.user_id, sm.role_in_shift
  FROM shifts s
  JOIN shift_members sm ON sm.shift_id = s.id
  JOIN users u ON u.id = sm.user_id
  WHERE s.area_id = p_area_id AND p_at >= s.starts_at AND p_at < s.ends_at AND u.disabled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM user_absences a
                    WHERE a.user_id = sm.user_id AND s.work_date BETWEEN a.starts_on AND a.ends_on)
$$;

-- -----------------------------------------------------------------------------
-- 2. Giờ công
-- -----------------------------------------------------------------------------
CREATE TABLE work_order_labor (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id  bigint NOT NULL REFERENCES work_orders,
  user_id        bigint NOT NULL REFERENCES users,
  started_at     timestamptz NOT NULL,
  ended_at       timestamptz NOT NULL,
  note           text,
  created_by     bigint NOT NULL REFERENCES users,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at > started_at),
  CHECK (ended_at - started_at <= interval '24 hours'),
  CHECK (ended_at <= created_at + interval '5 minutes')   -- không ghi giờ công cho tương lai
);
CREATE INDEX work_order_labor_wo ON work_order_labor (work_order_id);
CREATE TRIGGER work_order_labor_append_only BEFORE UPDATE OR DELETE ON work_order_labor
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER work_order_labor_no_truncate BEFORE TRUNCATE ON work_order_labor
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();

-- -----------------------------------------------------------------------------
-- 3. Quyền
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION fn_shift_member_check(), fn_on_duty(smallint, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fn_shift_member_check() TO maintai_api;
GRANT EXECUTE ON FUNCTION fn_on_duty(smallint, timestamptz) TO maintai_api, maintai_analyst;

GRANT SELECT ON user_absences, work_order_labor TO maintai_api, maintai_analyst;
GRANT INSERT (user_id, starts_on, ends_on, reason, note, created_by), DELETE ON user_absences TO maintai_api;
GRANT INSERT (work_order_id, user_id, started_at, ended_at, note, created_by) ON work_order_labor TO maintai_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO maintai_api;

COMMIT;
