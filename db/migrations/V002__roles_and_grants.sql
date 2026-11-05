-- =============================================================================
-- MaintAI — V002: vai trò DB và phân quyền (vùng tin cậy, mục 4.6 của thiết kế)
--
-- Vai trò nhóm (NOLOGIN). Tài khoản đăng nhập thật do vận hành tạo, ví dụ:
--   CREATE ROLE maintai_api_login    LOGIN PASSWORD '...' IN ROLE maintai_api;
--   CREATE ROLE maintai_worker_login LOGIN PASSWORD '...' IN ROLE maintai_worker;
-- Chủ sở hữu bảng là vai trò chạy migration (container `migrate`); chỉ vai trò đó
-- ghi được users, api_keys và dữ liệu tra cứu.
--
--   maintai_api      tiến trình api: hot path, vòng đời cảnh báo (qua hàm), CMMS, telemetry
--   maintai_worker   Copilot: chỉ đọc ngữ cảnh, ghi nội dung brief. KHÔNG ghi được alerts.
--   maintai_analyst  kỹ sư ML / giám sát: chỉ đọc; không thấy users, OTP, API key
-- =============================================================================
BEGIN;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['maintai_api', 'maintai_worker', 'maintai_analyst'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA telemetry FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO maintai_api, maintai_worker, maintai_analyst;
GRANT USAGE ON SCHEMA telemetry TO maintai_api, maintai_analyst;

-- Hàm SECURITY DEFINER: thu hồi quyền mặc định của PUBLIC rồi cấp đích danh.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fn_display_code(text, bigint), fn_area_in_shift(smallint, timestamptz)
  TO maintai_api, maintai_worker, maintai_analyst;
GRANT EXECUTE ON FUNCTION
  fn_alert_open(bigint, text, text, text, bigint, uuid),
  fn_alert_transition(bigint, integer, text, bigint, uuid, text, text),
  fn_machine_set_status(bigint, text, text, uuid)
  TO maintai_api;

-- ---------------------------------------------------------------------------
-- maintai_api
-- ---------------------------------------------------------------------------
-- Đọc toàn bộ lược đồ public (cần users.password_hash để xác thực).
GRANT SELECT ON ALL TABLES IN SCHEMA public TO maintai_api;

-- Hot path: bản ghi và dự đoán chỉ INSERT (bất biến).
GRANT INSERT ON sensor_readings, reading_quality_issues, predictions,
                prediction_failure_type_scores, prediction_explanations, prediction_rule_hits
  TO maintai_api;

-- alerts / alert_events / machines.status: KHÔNG có INSERT/UPDATE trực tiếp, chỉ qua hàm fn_*.

-- Brief: api tạo job, và vòng 5 s của C10 thu hồi job kẹt.
GRANT INSERT ON briefs TO maintai_api;
GRANT UPDATE (status, attempt_count, started_at, completed_at, error_message) ON briefs TO maintai_api;
GRANT INSERT, UPDATE (decision, note, submitted_at) ON brief_feedback TO maintai_api;

-- CMMS-lite
GRANT INSERT, UPDATE ON checklist_templates, checklist_template_items, pm_plans, spare_parts,
                        work_orders, work_order_items
  TO maintai_api;
GRANT INSERT ON spare_part_movements TO maintai_api;

-- Xác thực: OTP do api quản lý; users/api_keys thì không.
GRANT INSERT, UPDATE (attempt_count, consumed_at) ON otp_challenges TO maintai_api;

-- Registry qua API admin (promote/rollback, duyệt policy, kích hoạt KB).
GRANT UPDATE (stage) ON model_versions TO maintai_api;
GRANT INSERT ON model_stage_events TO maintai_api;
GRANT INSERT, UPDATE (status, approved_by, approved_at, activated_at) ON policy_versions TO maintai_api;
GRANT UPDATE (status, activated_by, activated_at) ON kb_versions TO maintai_api;

-- Vận hành
GRANT INSERT, UPDATE (status, resolution, closed_by, closed_at) ON incidents TO maintai_api;
GRANT INSERT ON audit_log TO maintai_api;

-- Telemetry: api ghi, nhưng không đọc lại được theo từng người.
GRANT INSERT ON telemetry.ui_sessions, telemetry.ui_events TO maintai_api;
GRANT UPDATE (ended_at) ON telemetry.ui_sessions TO maintai_api;
GRANT SELECT (id) ON telemetry.ui_sessions TO maintai_api;   -- cần cho FK / RETURNING id

-- ---------------------------------------------------------------------------
-- maintai_worker (containment: LLM bị thao túng cũng không sửa được cảnh báo)
-- ---------------------------------------------------------------------------
GRANT SELECT ON alerts, alert_repeat_hits, alert_kinds, machines, machine_types, areas,
                sensor_readings, predictions, prediction_failure_type_scores,
                prediction_explanations, prediction_rule_hits, failure_types, feature_definitions,
                kb_versions, kb_version_documents, kb_documents, kb_document_machine_types,
                kb_chunks, kb_chunk_key_points, safety_block_rules,
                checklist_templates, checklist_template_items,
                briefs, brief_contents, brief_retrievals, brief_items,
                brief_item_citations, brief_safety_chunks
  TO maintai_worker;
GRANT UPDATE (status, content_id, attempt_count, started_at, completed_at, error_message) ON briefs
  TO maintai_worker;
GRANT INSERT ON brief_contents, brief_retrievals, brief_items, brief_item_citations, brief_safety_chunks
  TO maintai_worker;

-- ---------------------------------------------------------------------------
-- maintai_analyst (chỉ đọc; không có dữ liệu định danh)
-- ---------------------------------------------------------------------------
GRANT SELECT ON ALL TABLES IN SCHEMA public TO maintai_analyst;
REVOKE SELECT ON users, otp_challenges, api_keys FROM maintai_analyst;
GRANT SELECT ON ALL TABLES IN SCHEMA telemetry TO maintai_analyst;

-- Danh bạ không chứa số điện thoại, hash mật khẩu hay mã giả danh.
CREATE VIEW v_user_directory AS
SELECT id, full_name, role_code, home_area_id, disabled_at IS NULL AS is_active FROM users;
GRANT SELECT ON v_user_directory TO maintai_analyst, maintai_api;

-- Sequence của cột identity
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO maintai_api, maintai_worker;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA telemetry TO maintai_api;

COMMIT;
