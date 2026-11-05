-- =============================================================================
-- MaintAI — V004: vá lỗi do QA phát hiện (qa/BUGS.md)
--   QA-DB-01  fn_alert_transition: p_expected_version = NULL bỏ qua khoá lạc quan
--             (`a.version <> NULL` là NULL nên IF không chạy). Nay NULL => MA409.
--   QA-DB-02  bảng chỉ-ghi-thêm vẫn TRUNCATE được (trigger FOR EACH ROW không bắt TRUNCATE).
-- CREATE OR REPLACE giữ nguyên chữ ký nên quyền EXECUTE của V002 không đổi.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION fn_alert_transition(
  p_alert_id          bigint,
  p_expected_version  integer,
  p_to_status         text,
  p_actor_user_id     bigint,
  p_trace_id          uuid,
  p_note              text DEFAULT NULL,
  p_outcome           text DEFAULT NULL
) RETURNS alerts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a            alerts;
  v_from       text;
  v_actor_kind text := CASE WHEN p_actor_user_id IS NULL THEN 'SYSTEM' ELSE 'USER' END;
  v_role       text;
BEGIN
  SELECT * INTO a FROM alerts WHERE id = p_alert_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cảnh báo % không tồn tại', p_alert_id USING ERRCODE = 'no_data_found';
  END IF;
  -- QA-DB-01: thiếu version không được coi là "khớp".
  IF p_expected_version IS NULL OR a.version <> p_expected_version THEN
    RAISE EXCEPTION 'Cảnh báo % đã được cập nhật (version % ≠ %)', a.code, a.version, coalesce(p_expected_version::text, 'NULL')
      USING ERRCODE = 'MA409';
  END IF;
  v_from := a.status;

  IF NOT EXISTS (SELECT 1 FROM alert_status_transitions t
                 WHERE t.from_status = v_from AND t.to_status = p_to_status AND t.actor_kind = v_actor_kind) THEN
    RAISE EXCEPTION 'Không cho phép % → % bởi %', v_from, p_to_status, v_actor_kind USING ERRCODE = 'MA422';
  END IF;

  IF v_actor_kind = 'USER' THEN
    SELECT u.role_code INTO v_role FROM users u WHERE u.id = p_actor_user_id AND u.disabled_at IS NULL;
    IF v_role IS NULL THEN
      RAISE EXCEPTION 'Người dùng % không tồn tại hoặc đã bị khoá', p_actor_user_id USING ERRCODE = 'MA401';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM alert_transition_roles r
                   WHERE r.from_status = v_from AND r.to_status = p_to_status AND r.role_code = v_role) THEN
      RAISE EXCEPTION 'Vai trò % không được chuyển % → %', v_role, v_from, p_to_status USING ERRCODE = 'MA403';
    END IF;
  END IF;

  UPDATE alerts
     SET status = p_to_status, outcome = p_outcome, version = version + 1
   WHERE id = p_alert_id
  RETURNING * INTO a;

  INSERT INTO alert_events (alert_id, from_status, to_status, actor_kind, actor_user_id, note, trace_id)
  VALUES (p_alert_id, v_from, p_to_status, v_actor_kind, p_actor_user_id, p_note, p_trace_id);

  INSERT INTO audit_log (actor_kind, actor_user_id, action, object_type, object_id, trace_id, details)
  VALUES (v_actor_kind, p_actor_user_id, 'alert.transition', 'alert', p_alert_id::text, p_trace_id,
          jsonb_build_object('from', v_from, 'to', p_to_status, 'outcome', p_outcome, 'version', a.version));
  RETURN a;
END $$;

-- QA-DB-02: chặn TRUNCATE trên bảng chỉ-ghi-thêm (kể cả chủ sở hữu).
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER alert_events_no_truncate BEFORE TRUNCATE ON alert_events
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();
CREATE TRIGGER spare_part_movements_no_truncate BEFORE TRUNCATE ON spare_part_movements
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();

COMMIT;
