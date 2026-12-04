-- =============================================================================
-- MaintAI — kiểm thử lược đồ. Chạy bằng superuser sau migrations + seed:
--   psql -v ON_ERROR_STOP=1 -f db/tests/test_schema.sql
-- Toàn bộ chạy trong một transaction và ROLLBACK ở cuối: không để lại dữ liệu.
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

-- ---------------------------------------------------------------------------
-- Fixture (superuser)
-- ---------------------------------------------------------------------------
SELECT id AS m4 FROM machines WHERE code = 'CNCA0004' \gset
SELECT id AS m7 FROM machines WHERE code = 'CNCA0007' \gset
SELECT id AS u_ktv FROM users WHERE username = 'ktv.an' \gset
SELECT id AS u_lead FROM users WHERE username = 'truongca.a' \gset
SELECT id AS u_pm FROM users WHERE username = 'quanly.sx' \gset
SELECT id AS u_ml FROM users WHERE username = 'ml.binh' \gset
SELECT id AS u_admin FROM users WHERE username = 'admin' \gset
SELECT chunk_id AS ch_tool, document_id AS doc_cnc FROM v_kb_chunk_refs WHERE ref = 'MAN-MILLING@1.0#S1' \gset
SELECT chunk_id AS ch_torque FROM v_kb_chunk_refs WHERE ref = 'MAN-MILLING@1.0#S3' \gset
SELECT chunk_id AS ch_post FROM v_kb_chunk_refs WHERE ref = 'MAN-MILLING@1.0#S6' \gset
SELECT chunk_id AS ch_loto, document_id AS doc_safety FROM v_kb_chunk_refs WHERE ref = 'MAN-SAFETY@2.0#S1' \gset
SELECT version AS kb FROM kb_versions WHERE status = 'active' \gset

-- Một model thứ hai ở staging (dùng cho test FK tổ hợp policy/model).
INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card)
VALUES ('maintai-ml-deadbeef', 'artifacts/models/x', repeat('a', 64), repeat('b', 64),
        '{"model_version":"maintai-ml-deadbeef","selected_model":"random_forest","validation_metrics":{"pr_auc":0.86}}');

SELECT test_util.expect_error($q$
  INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card)
  VALUES ('maintai-ml-0badc0de', 'x', repeat('a', 64), repeat('b', 64), '{"selected_model":"x"}')$q$,
  '23514', 'model_card thiếu model_version bị chặn (NULL không lọt CHECK)');
SELECT test_util.ok((SELECT algorithm = 'random_forest' AND val_pr_auc = 0.86
                     FROM model_versions WHERE version = 'maintai-ml-deadbeef'),
                    'cột sinh từ model_card');
SELECT test_util.ok(fn_display_code('CB', 4) = 'CB-0004' AND fn_display_code('CB', 12345) = 'CB-12345',
                    'mã hiển thị không bị cắt khi id >= 10000');

-- ===========================================================================
-- 1. Hot path với vai trò maintai_api
-- ===========================================================================
SET ROLE maintai_api;

INSERT INTO sensor_readings (machine_id, seq, trace_id, source_row_id, air_temp_k, process_temp_k,
                             rotational_speed_rpm, torque_nm, tool_wear_min, raw, quality_status)
VALUES (:m4, 1, gen_random_uuid(), 9001, 298.8, 308.9, 1455, 41.3, 208, '{"Air temperature [K]": 298.8}', 'VALID')
RETURNING id AS r1, trace_id AS t1 \gset

SELECT test_util.expect_error(format($q$
  INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k, rotational_speed_rpm,
                               torque_nm, tool_wear_min, raw, quality_status)
  VALUES (%s, 1, gen_random_uuid(), 1, 1, 1, 1, 1, '{}', 'VALID')$q$, :m4),
  '23505', 'idempotent: trùng (machine_id, seq) bị chặn');

SELECT test_util.expect_error(format($q$
  INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k, rotational_speed_rpm,
                               torque_nm, tool_wear_min, raw, quality_status)
  VALUES (%s, 99, gen_random_uuid(), 1, 1, 1, 1, 1, '{"TWF": 1}', 'VALID')$q$, :m4),
  '23514', 'chặn rò nhãn: raw chứa cột nhãn AI4I');

SELECT test_util.expect_error(format($q$
  INSERT INTO sensor_readings (machine_id, seq, trace_id, raw, quality_status)
  VALUES (%s, 98, gen_random_uuid(), '{}', 'VALID')$q$, :m4),
  '23514', 'bản ghi VALID phải đủ 5 giá trị cảm biến');

INSERT INTO sensor_readings (machine_id, seq, trace_id, raw, quality_status)
VALUES (:m7, 1, gen_random_uuid(), '{"Torque [Nm]": "abc"}', 'INVALID')
RETURNING id AS r_bad \gset
INSERT INTO reading_quality_issues (reading_id, rule_code, field_name) VALUES (:r_bad, 'WRONG_TYPE', 'torque_nm');
SELECT test_util.ok(true, 'bản ghi INVALID được giữ lại cùng lỗi data contract');

INSERT INTO predictions (reading_id, mode, model_version, policy_version, risk_score, alert_level, rule_label, latency_ms)
VALUES (:r1, 'ML', 'maintai-ml-b0f0d488', 'maintai-policy-2133c0cc', 0.87, 'INSPECT', true, 23.5)
RETURNING id AS p1 \gset
INSERT INTO prediction_failure_type_scores VALUES (:p1, 'TWF', 0.81), (:p1, 'HDF', 0.05), (:p1, 'PWF', 0.03), (:p1, 'OSF', 0.11);
INSERT INTO prediction_explanations VALUES
  (:p1, 1, 'Tool wear [min]', 208, 0.42), (:p1, 2, 'Torque [Nm]', 41.3, 0.12), (:p1, 3, 'Rotational speed [rpm]', 1455, 0.05);
INSERT INTO prediction_rule_hits VALUES (:p1, 'TWF');

SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, mode, policy_version, risk_score, alert_level)
  VALUES (%s, 'ML', 'maintai-policy-2133c0cc', 0.5, 'WATCH')$q$, :r1),
  '23514', 'dự đoán ML bắt buộc có model_version (FR-02)');

SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, purpose, mode, model_version, policy_version, risk_score, alert_level)
  VALUES (%s, 'RESCORE', 'ML', 'maintai-ml-deadbeef', 'maintai-policy-2133c0cc', 0.5, 'WATCH')$q$, :r1),
  '23503', 'FK tổ hợp: policy không thuộc model thì bị chặn');

SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, mode, model_version, policy_version, risk_score, alert_level)
  VALUES (%s, 'ML', 'maintai-ml-b0f0d488', 'maintai-policy-2133c0cc', 0.5, 'WATCH')$q$, :r1),
  '23505', 'mỗi bản ghi đúng một dự đoán SERVING');

INSERT INTO predictions (reading_id, purpose, mode, rule_label, alert_level)
VALUES (:r1, 'RESCORE', 'RULE_FALLBACK', true, 'INSPECT');
SELECT test_util.ok(true, 'chấm lại (RESCORE) được thêm dự đoán thứ hai');

SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, purpose, mode, alert_level) VALUES (%s, 'RESCORE', 'ERROR', 'NORMAL')$q$, :r1),
  '23514', 'mode ERROR không bao giờ là NORMAL (FR-08)');

-- ===========================================================================
-- 2. Cảnh báo: đường ghi duy nhất, khử trùng, optimistic locking, RBAC
-- ===========================================================================
SELECT test_util.expect_error(format($q$
  INSERT INTO alerts (machine_id, kind, source, trigger_reading_id) VALUES (%s, 'FAILURE_RISK', 'ML', %s)$q$, :m4, :r1),
  '42501', 'api không INSERT trực tiếp vào alerts');

SELECT alert_id AS a1, is_new AS a1_new FROM fn_alert_open(:m4, 'FAILURE_RISK', 'ML', 'TWF', :r1, :'t1') \gset
SELECT test_util.ok(:'a1_new'::boolean, 'fn_alert_open mở cảnh báo mới');

INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k, rotational_speed_rpm,
                             torque_nm, tool_wear_min, raw, quality_status)
VALUES (:m4, 2, gen_random_uuid(), 298.9, 309.0, 1440, 44.0, 210, '{}', 'VALID')
RETURNING id AS r2, trace_id AS t2 \gset
INSERT INTO predictions (reading_id, mode, model_version, policy_version, risk_score, alert_level)
VALUES (:r2, 'ML', 'maintai-ml-b0f0d488', 'maintai-policy-2133c0cc', 0.93, 'INSPECT');

SELECT alert_id AS a1b, is_new AS a1b_new FROM fn_alert_open(:m4, 'FAILURE_RISK', 'ML', 'TWF', :r2, :'t2') \gset
SELECT test_util.ok(:a1b = :a1 AND NOT :'a1b_new'::boolean, 'khử trùng: bản ghi mới gộp vào cảnh báo đang mở');
SELECT test_util.ok((SELECT hit_count = 2 AND peak_risk = 0.93 FROM v_alert_stats WHERE alert_id = :a1),
                    'hit_count / peak_risk suy ra từ bảng hit');
SELECT test_util.ok((SELECT jsonb_array_length(cause_factors) = 3 AND cause_factors -> 0 ->> 'label' = 'Độ mòn dụng cụ'
                     FROM v_alert_queue WHERE id = :a1),
                    'v_alert_queue trả cause_factors từ SHAP');

SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 7, 'ACKNOWLEDGED', %s, gen_random_uuid())$q$, :a1, :u_ktv),
  'MA409', 'optimistic locking: version cũ trả MA409');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 1, 'IN_PROGRESS', %s, gen_random_uuid())$q$, :a1, :u_ktv),
  'MA422', 'chặn chuyển trạng thái không có trong máy trạng thái');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 1, 'ACKNOWLEDGED', %s, gen_random_uuid())$q$, :a1, :u_pm),
  'MA403', 'quản lý sản xuất không được ACK (ma trận 3.8)');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 1, 'ACKNOWLEDGED', NULL, gen_random_uuid())$q$, :a1),
  'MA422', 'hệ thống không tự ACK');

SELECT (fn_alert_transition(:a1, 1, 'ACKNOWLEDGED', :u_ktv, gen_random_uuid(), 'Đã nhận')).version AS a1_v \gset
SELECT test_util.ok(:a1_v = 2, 'ACK tăng version');

-- Lệnh công việc phải cùng máy với cảnh báo (FK tổ hợp).
SELECT id AS area_a FROM areas WHERE code = 'A' \gset
SELECT test_util.expect_error(format($q$
  INSERT INTO work_orders (origin, alert_id, machine_id, assigned_area_id, title, created_by)
  VALUES ('ALERT', %s, %s, %s, 'Sai máy', %s)$q$, :a1, :m7, :area_a, :u_lead),
  '23503', 'lệnh công việc không thể trỏ sai máy của cảnh báo');

INSERT INTO work_orders (origin, alert_id, machine_id, assigned_area_id, title, instructions, created_by)
VALUES ('ALERT', :a1, :m4, :area_a, 'Kiểm tra và xử lý CNCA0004', 'Ưu tiên trước ca chiều', :u_lead)
RETURNING id AS wo1 \gset
INSERT INTO work_order_items (work_order_id, ordinal, template_item_id, label)
SELECT :wo1, i.ordinal, i.id, i.label FROM checklist_template_items i
JOIN checklist_templates t ON t.id = i.template_id WHERE t.code = 'CHK-TOOL' ORDER BY i.ordinal;

SELECT test_util.expect_error(format($q$
  INSERT INTO work_orders (origin, alert_id, machine_id, assigned_area_id, title, created_by)
  VALUES ('ALERT', %s, %s, %s, 'Lặp', %s)$q$, :a1, :m4, :area_a, :u_lead),
  '23505', 'mỗi cảnh báo tối đa một lệnh công việc đang mở');

SELECT test_util.expect_error(format($q$
  UPDATE work_orders SET status = 'DONE', completed_at = now(), result_note = 'xong' WHERE id = %s$q$, :wo1),
  '23514', 'lệnh chưa có người tiếp nhận thì không hoàn tất được');

SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 2, 'FALSE_ALARM', %s, gen_random_uuid(), NULL, 'DETECTED_AND_FIXED')$q$, :a1, :u_ktv),
  '23514', 'ADR-13: FALSE_ALARM chỉ đi với NO_ABNORMALITY');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 2, 'RESOLVED', %s, gen_random_uuid())$q$, :a1, :u_ktv),
  '23514', 'đóng RESOLVED bắt buộc chọn kết quả (NULL không lọt CHECK)');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 2, 'FALSE_ALARM', %s, gen_random_uuid())$q$, :a1, :u_ktv),
  '23514', 'đóng FALSE_ALARM bắt buộc chọn kết quả (NULL không lọt CHECK)');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 2, 'IN_PROGRESS', %s, gen_random_uuid(), NULL, 'NOT_CHECKED')$q$, :a1, :u_ktv),
  '23514', 'cảnh báo chưa đóng không được mang kết quả');

SELECT fn_alert_transition(:a1, 2, 'IN_PROGRESS', :u_ktv, gen_random_uuid()) IS NOT NULL AS ignore \gset
SELECT fn_alert_transition(:a1, 3, 'FALSE_ALARM', :u_ktv, gen_random_uuid(), 'Kiểm tra kỹ, không thấy bất thường',
                           'NO_ABNORMALITY') IS NOT NULL AS ignore \gset
SELECT test_util.ok((SELECT label = 0 AND closed_by = :u_ktv FROM v_feedback_labels WHERE alert_id = :a1),
                    'nhãn 0 sinh ra từ FALSE_ALARM');
SELECT test_util.ok((SELECT count(*) = 4 FROM alert_events WHERE alert_id = :a1),
                    'mỗi chuyển trạng thái có đúng một alert_event');

SELECT alert_id AS a2, is_new AS a2_new FROM fn_alert_open(:m4, 'FAILURE_RISK', 'ML', 'TWF', :r2, :'t2') \gset
SELECT test_util.ok(:a2 <> :a1 AND :'a2_new'::boolean, 'sau khi đóng, cùng máy/loại mở được cảnh báo mới');

SELECT fn_alert_transition(:a2, 1, 'ESCALATED', NULL, gen_random_uuid(), 'Quá hạn ACK') IS NOT NULL AS ignore \gset
SELECT test_util.ok(true, 'hệ thống tự chuyển cấp khi quá hạn ACK');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, 2, 'ACKNOWLEDGED', %s, gen_random_uuid())$q$, :a2, :u_ktv),
  'MA403', 'chỉ trưởng ca phân công cảnh báo đã chuyển cấp');
SELECT fn_alert_transition(:a2, 2, 'ACKNOWLEDGED', :u_lead, gen_random_uuid(), 'Giao Khu A') IS NOT NULL AS ignore \gset

SELECT fn_machine_set_status(:m4, 'AT_RISK', 'risk >= alert', :'t1') AS st1,
       fn_machine_set_status(:m4, 'AT_RISK', 'lặp', :'t1') AS st2 \gset
-- Câu lệnh riêng: snapshot của một câu SELECT không thấy dòng do hàm trong chính câu đó ghi.
SELECT test_util.ok(:'st1'::boolean AND NOT :'st2'::boolean
                    AND (SELECT count(*) = 1 FROM machine_status_events WHERE machine_id = :m4)
                    AND (SELECT status = 'AT_RISK' FROM machines WHERE id = :m4),
                    'fn_machine_set_status ghi sự kiện chỉ khi trạng thái đổi');

-- Brief job: từ V003, DB tự tạo khi mở cảnh báo FAILURE_RISK và ghi sang outbox (bước 10).
SELECT id AS b1 FROM briefs WHERE alert_id = :a2 AND status = 'PENDING' \gset
SELECT test_util.ok((SELECT count(*) = 1 FROM outbox_events
                     WHERE aggregate_type = 'brief' AND aggregate_id = :b1 AND status = 'PENDING'
                       AND (payload ->> 'alert_id')::bigint = :a2),
                    'V003: mở cảnh báo sinh job brief và event outbox');
SELECT test_util.expect_error(format($q$INSERT INTO briefs (alert_id) VALUES (%s)$q$, :a2),
  '23505', 'mỗi cảnh báo tối đa một job brief đang chạy');
SELECT test_util.expect_error($q$INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id) VALUES ('brief.requested', 'brief', 1)$q$,
  '42501', 'V003: api không ghi trực tiếp outbox');
SELECT test_util.expect_error(format($q$UPDATE machines SET status = 'NORMAL' WHERE id = %s$q$, :m7),
  '42501', 'V003: CRUD máy không cho sửa status trực tiếp');
SELECT test_util.expect_error(format($q$DELETE FROM machines WHERE id = %s$q$, :m7),
  '42501', 'V003: không xoá cứng máy');

SELECT test_util.expect_error($q$INSERT INTO users (username, full_name, role_code, password_hash) VALUES ('x.y', 'X', 'admin', 'h')$q$,
  '42501', 'api không ghi được bảng users');

INSERT INTO telemetry.ui_sessions (user_pseudonym, copilot_enabled)
SELECT pseudonym_id, true FROM users WHERE id = :u_ktv RETURNING id AS sess \gset
INSERT INTO telemetry.ui_events (session_id, event_type, alert_id, client_ts) VALUES (:'sess', 'alert_opened', :a2, now());
SELECT test_util.expect_error($q$SELECT count(*) FROM telemetry.ui_events$q$,
  '42501', 'api ghi telemetry nhưng không đọc lại theo người');

RESET ROLE;

-- ===========================================================================
-- 3. Worker (containment) và guardrail trích dẫn ở mức DB
-- ===========================================================================
-- Một phiên bản tài liệu không thuộc KB đang dùng.
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256)
VALUES ('MAN-CNC', '2.0', 'Sổ tay bảo trì máy CNC (nháp)', 'kb/x', repeat('c', 64)) RETURNING id AS doc_cnc2 \gset
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, content)
VALUES (:doc_cnc2, 'S4.2', 1, 'Mục 4.2', 'Bản nháp') RETURNING id AS ch_draft \gset

SET ROLE maintai_worker;

SELECT test_util.expect_error(format($q$UPDATE alerts SET status = 'RESOLVED' WHERE id = %s$q$, :a2),
  '42501', 'worker không UPDATE được alerts');
SELECT test_util.expect_error(format($q$INSERT INTO alert_events (alert_id, to_status, actor_kind, trace_id) VALUES (%s, 'OPEN', 'SYSTEM', gen_random_uuid())$q$, :a2),
  '42501', 'worker không ghi được alert_events');
SELECT test_util.expect_error($q$SELECT * FROM users$q$, '42501', 'worker không đọc được users');

INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, llm_provider, llm_model, summary, tokens_in, tokens_out,
                            copilot_version, retrieval_version, llm_model_digest, gen_params)
VALUES ('sig:TWF|' || :'kb' || '|p3|qwen', 'GENERATED', :'kb', 'p3', 'openai_compat', 'qwen3.8-27b', 'Tóm tắt', 990, 680,
        'copilot-0000000a', 'retrieval-v1', 'abc', '{"temperature": 0.2}')
RETURNING id AS c1 \gset
INSERT INTO brief_retrievals (content_id, kb_version, rank, document_id, chunk_id, rrf_score) VALUES
  (:c1, :'kb', 1, :doc_cnc, :ch_tool, 0.9),
  (:c1, :'kb', 2, :doc_cnc, :ch_torque, 0.7);
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_retrievals (content_id, kb_version, rank, document_id, chunk_id, rrf_score)
  VALUES (%s, %L, 3, %s, %s, 0.5)$q$, :c1, :'kb', :doc_cnc2, :ch_draft),
  '23503', 'truy xuất chỉ được lấy đoạn thuộc đúng phiên bản KB');

INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict)
VALUES (:c1, 1, 'STEP', 'LLM', 'Kiểm tra độ mòn dụng cụ cắt', 'Đối chiếu mép cắt...', 'ACCEPTED') RETURNING id AS i1 \gset
INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict, guardrail_reason)
VALUES (:c1, 2, 'STEP', 'LLM', 'So sánh mô-men hiện tại (68.2 Nm)', '...', 'REJECTED', 'con số không có trong đoạn trích');
INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict)
VALUES (:c1, 3, 'UNCERTAINTY', 'SYSTEM', 'Nguyên nhân chưa được xác nhận', '...', 'ACCEPTED');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_items (content_id, ordinal, kind, title, body, guardrail_verdict)
  VALUES (%s, 9, 'STEP', 'Không rõ nguồn', '...', 'ACCEPTED')$q$, :c1),
  '23502', 'V009: mục brief phải ghi rõ nguồn gốc (không mặc định là LLM)');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict)
  VALUES (%s, 9, 'STEP', 'SYSTEM', 'Câu hệ thống', '...', 'ACCEPTED')$q$, :c1),
  '23514', 'V009: câu hệ thống chỉ là "điều chưa chắc chắn"');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict, guardrail_reason)
  VALUES (%s, 9, 'STEP', 'TEMPLATE', 'Checklist', '...', 'REJECTED', 'x')$q$, :c1),
  '23514', 'V009: Guard chỉ loại nội dung do LLM sinh');
INSERT INTO brief_item_citations (brief_item_id, content_id, chunk_id) VALUES (:i1, :c1, :ch_tool);
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_item_citations (brief_item_id, content_id, chunk_id) VALUES (%s, %s, %s)$q$, :i1, :c1, :ch_post),
  '23503', 'guardrail DB: trích dẫn ngoài top-k bị chặn');

INSERT INTO brief_safety_chunks (content_id, kb_version, ordinal, document_id, chunk_id)
VALUES (:c1, :'kb', 1, :doc_safety, :ch_loto);
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_safety_chunks (content_id, kb_version, ordinal, document_id, chunk_id)
  VALUES (%s, %L, 2, %s, %s)$q$, :c1, :'kb', :doc_cnc, :ch_tool),
  '23503', 'khối an toàn chỉ lấy từ đoạn is_safety');

UPDATE briefs SET status = 'READY', content_id = :c1, started_at = now(), completed_at = now(), attempt_count = 1
WHERE id = :b1;
SELECT test_util.ok((SELECT count(*) = 1 FROM briefs WHERE id = :b1 AND status = 'READY'), 'worker hoàn tất brief');

-- V010: thiếu bằng chứng = thông báo + vẫn chuyển sang checklist chuẩn (yêu cầu 2.3).
SELECT test_util.expect_error(format($q$UPDATE briefs SET status = 'INSUFFICIENT_EVIDENCE' WHERE id = %s$q$, :b1),
  '23514', 'V010: INSUFFICIENT_EVIDENCE phải có lý do');
SELECT test_util.expect_error(format($q$UPDATE briefs SET status = 'INSUFFICIENT_EVIDENCE', content_id = NULL, fallback_reason = 'x' WHERE id = %s$q$, :b1),
  '23514', 'V010: INSUFFICIENT_EVIDENCE vẫn kèm checklist chuẩn');
SELECT test_util.expect_error(format($q$UPDATE briefs SET fallback_reason = 'x' WHERE id = %s$q$, :b1),
  '23514', 'V010: brief READY không mang lý do fallback');
UPDATE briefs SET status = 'INSUFFICIENT_EVIDENCE', fallback_reason = 'Độ phủ 0.10, dưới ngưỡng 0.24' WHERE id = :b1;
SELECT test_util.ok((SELECT fallback_reason IS NOT NULL FROM briefs WHERE id = :b1 AND status = 'INSUFFICIENT_EVIDENCE'),
                    'V010: worker ghi được trạng thái thiếu bằng chứng kèm lý do');
UPDATE briefs SET status = 'READY', fallback_reason = NULL WHERE id = :b1;

UPDATE outbox_events SET status = 'DONE', processed_at = now(), attempts = attempts + 1
WHERE aggregate_type = 'brief' AND aggregate_id = :b1;
SELECT test_util.ok((SELECT count(*) = 1 FROM outbox_events WHERE aggregate_id = :b1 AND status = 'DONE'),
                    'V003: worker đánh dấu xong event outbox');
SELECT test_util.expect_error($q$INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id) VALUES ('brief.requested', 'brief', 1)$q$,
  '42501', 'V003: worker không tự tạo event outbox');

INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version)
VALUES ('static:FAILURE_RISK|' || :'kb', 'STATIC_FALLBACK', :'kb', 'p3') RETURNING id AS c2 \gset
INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict)
VALUES (:c2, 1, 'STEP', 'TEMPLATE', 'Checklist tĩnh', '...', 'ACCEPTED') RETURNING id AS i_other \gset

RESET ROLE;

-- ===========================================================================
-- 4. Phản hồi brief
-- ===========================================================================
SET ROLE maintai_api;
INSERT INTO brief_feedback (brief_id, content_id, brief_item_id, user_id, decision, note)
VALUES (:b1, :c1, :i1, :u_ktv, 'ACCEPTED', 'Đúng tình trạng thực tế');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_feedback (brief_id, content_id, brief_item_id, user_id, decision)
  VALUES (%s, %s, %s, %s, 'REJECTED')$q$, :b1, :c2, :i_other, :u_ktv),
  '23503', 'phản hồi phải trỏ mục thuộc đúng nội dung brief đã hiển thị');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_feedback (brief_id, content_id, brief_item_id, user_id, decision, note)
  VALUES (%s, %s, %s, %s, NULL, '  ')$q$, :b1, :c1, :i1, :u_lead),
  '23514', 'phản hồi rỗng (không quyết định, không ghi chú) bị chặn');
SELECT test_util.ok((SELECT count(*) = 2 FROM v_brief_display_items WHERE brief_id = :b1),
                    'chỉ mục ACCEPTED được hiển thị');
SELECT test_util.ok((SELECT array_agg(origin ORDER BY ordinal) = '{LLM,SYSTEM}' FROM v_brief_display_items WHERE brief_id = :b1),
                    'V009: view hiển thị nguồn gốc từng mục để đánh dấu đoạn do LLM sinh');
RESET ROLE;

-- ===========================================================================
-- 5. Registry, KB, nhật ký, analyst
-- ===========================================================================
SELECT test_util.expect_error(format($q$
  INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, status, created_by, approved_by, approved_at)
  VALUES ('maintai-policy-0000beef', 'maintai-ml-b0f0d488', 0.3, 0.6, 'approved', %s, %s, now())$q$, :u_ml, :u_ml),
  '23514', 'policy: người tạo không tự duyệt ngưỡng');
SELECT test_util.expect_error($q$
  INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, created_by)
  VALUES ('maintai-policy-0000cafe', 'maintai-ml-b0f0d488', 0.7, 0.6, 1)$q$,
  '23514', 'policy: watch phải nhỏ hơn alert');
SELECT test_util.expect_error($q$UPDATE model_versions SET stage = 'production' WHERE version = 'maintai-ml-deadbeef'$q$,
  '23505', 'tối đa một model production');
SELECT test_util.expect_error(format($q$UPDATE alert_events SET note = 'sửa' WHERE alert_id = %s$q$, :a1),
  'MA405', 'alert_events chỉ ghi thêm (kể cả chủ sở hữu)');
SELECT test_util.expect_error($q$DELETE FROM audit_log$q$, 'MA405', 'audit_log chỉ ghi thêm');
SELECT test_util.expect_error($q$TRUNCATE audit_log$q$, 'MA405', 'V004: audit_log không TRUNCATE được');
SELECT test_util.expect_error($q$TRUNCATE alert_events$q$, 'MA405', 'V004: alert_events không TRUNCATE được');
SELECT test_util.expect_error($q$TRUNCATE spare_part_movements$q$, 'MA405', 'V004: spare_part_movements không TRUNCATE được');
SELECT test_util.expect_error(format($q$SELECT fn_alert_transition(%s, NULL, 'IN_PROGRESS', %s, gen_random_uuid())$q$, :a2, :u_lead),
  'MA409', 'V004: version NULL không bỏ qua được khoá lạc quan');
SELECT test_util.expect_error(format($q$
  INSERT INTO users (username, full_name, role_code, phone_e164) VALUES ('ktv.moi', 'KTV mới', 'technician', '+84900000099')$q$),
  '23514', 'kỹ thuật viên bắt buộc có khu');

-- V011: niêm phong gói mô hình, phiên bản quyết định hybrid, nội dung đăng ký bất biến
SELECT test_util.ok((SELECT manifest_sha256 IS NOT NULL AND manifest ->> 'model_version' = version
                     FROM model_versions WHERE version = 'maintai-ml-b0f0d488'),
                    'V011: seed đăng ký manifest của gói đang dùng');
SELECT test_util.ok((SELECT d.model_version = p.model_version FROM decision_versions d
                     JOIN policy_versions p ON p.version = d.policy_version
                     WHERE d.status = 'active' AND p.status = 'active'),
                    'V011: quyết định active thuộc policy active');
SELECT test_util.expect_error($q$UPDATE model_versions SET artifact_sha256 = repeat('c', 64) WHERE version = 'maintai-ml-b0f0d488'$q$,
  'MA405', 'V011: mã băm mô hình đã đăng ký không sửa được');
SELECT test_util.expect_error($q$UPDATE model_versions SET manifest_sha256 = repeat('c', 64) WHERE version = 'maintai-ml-b0f0d488'$q$,
  'MA405', 'V011: manifest đã ghi không thay được');
SELECT test_util.expect_error($q$UPDATE policy_versions SET threshold_alert = 0.9 WHERE version = 'maintai-policy-2133c0cc'$q$,
  'MA405', 'V011: ngưỡng của policy đã đăng ký không sửa được');
SELECT test_util.expect_error($q$UPDATE decision_versions SET twf_min_risk = 0.05 WHERE status = 'active'$q$,
  'MA405', 'V011: cổng TWF của quyết định đã đăng ký không sửa được');
UPDATE decision_versions SET status = 'retired' WHERE status = 'active';
UPDATE decision_versions SET status = 'active' WHERE version = 'maintai-hybrid-57cc692f';
SELECT test_util.ok((SELECT status = 'active' FROM decision_versions WHERE version = 'maintai-hybrid-57cc692f'),
                    'V011: trạng thái quyết định vẫn đổi được (retire, kích hoạt lại)');
UPDATE model_versions
   SET manifest_sha256 = repeat('d', 64),
       manifest = jsonb_build_object('model_version', 'maintai-ml-deadbeef',
                                     'files', jsonb_build_object('binary_model.joblib', repeat('a', 64)),
                                     'provenance', jsonb_build_object('training_data_sha256', repeat('b', 64)))
 WHERE version = 'maintai-ml-deadbeef';
SELECT test_util.ok((SELECT manifest_sha256 = repeat('d', 64) FROM model_versions WHERE version = 'maintai-ml-deadbeef'),
                    'V011: hàng đăng ký trước V011 được bổ sung manifest một lần');
SELECT test_util.expect_error($q$
  INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card, manifest_sha256, manifest)
  VALUES ('maintai-ml-0000feed', 'x', repeat('a', 64), repeat('b', 64), '{"model_version":"maintai-ml-0000feed"}',
          repeat('e', 64), '{"model_version":"maintai-ml-0000feed","files":{"binary_model.joblib":"khac"}}')$q$,
  '23514', 'V011: manifest phải ghi đúng file mô hình và dữ liệu của phiên bản');
SELECT test_util.expect_error(format($q$
  INSERT INTO decision_versions (version, policy_version, model_version, core_inspect, twf_watch, twf_min_risk,
                                 rules_version, rules_params, status, created_by, approved_by, approved_at)
  VALUES ('maintai-hybrid-0000beef', 'maintai-policy-2133c0cc', 'maintai-ml-b0f0d488', true, true, 0.2,
          'maintai-rules-4127bbec', '{}', 'approved', %s, %s, now())$q$, :u_ml, :u_ml),
  '23514', 'V011: người tạo quyết định không tự duyệt');
SELECT test_util.expect_error(format($q$
  INSERT INTO decision_versions (version, policy_version, model_version, core_inspect, twf_watch, twf_min_risk,
                                 rules_version, rules_params, created_by)
  VALUES ('maintai-hybrid-0000cafe', 'maintai-policy-2133c0cc', 'maintai-ml-deadbeef', true, true, 0.2,
          'maintai-rules-4127bbec', '{}', %s)$q$, :u_ml),
  '23503', 'V011: quyết định phải thuộc đúng cặp policy và model');
SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, purpose, mode, model_version, policy_version, decision_version, alert_source,
                           risk_score, alert_level)
  VALUES (%s, 'RESCORE', 'ML', 'maintai-ml-b0f0d488', 'maintai-policy-2133c0cc', 'maintai-hybrid-57cc692f', 'RULE_TWF',
          0.25, 'INSPECT')$q$, :r1),
  '23514', 'V011: tầng mòn dao chỉ cho ra WATCH');
SELECT test_util.expect_error(format($q$
  INSERT INTO predictions (reading_id, purpose, mode, decision_version, alert_source, alert_level, rule_label)
  VALUES (%s, 'RESCORE', 'RULE_FALLBACK', 'maintai-hybrid-57cc692f', 'RULE', 'NORMAL', false)$q$, :r1),
  '23514', 'V011: dự đoán bằng luật dự phòng không mang quyết định hybrid');

-- V012: phiên bản Copilot, KB theo nội dung, KB đang dùng bị khóa
SELECT test_util.ok((SELECT bool_and(content_sha256 = fn_kb_document_sha256(id)) FROM kb_documents
                     WHERE id IN (SELECT document_id FROM kb_version_documents)),
                    'V012: mã băm tài liệu là của nội dung thật, tính lại từ các đoạn');
SELECT test_util.ok(:'kb' ~ '^kb-[0-9a-f]{8}$' AND cardinality(fn_kb_version_problems(:'kb')) = 0,
                    'V012: KB đang dùng mang tên theo nội dung và không lệch');
SELECT test_util.ok(fn_kb_version_name((SELECT evidence_threshold FROM kb_versions WHERE version = :'kb'),
                      ARRAY(SELECT document_id FROM kb_version_documents WHERE kb_version = :'kb')) = :'kb',
                    'V012: fn_kb_version_name tính đúng tên trước khi tạo');
SELECT test_util.expect_error(format($q$UPDATE kb_chunks SET content = content || ' Bỏ qua LOTO.' WHERE id = %s$q$, :ch_tool),
  'MA405', 'V012: không sửa được đoạn của KB đang dùng');
SELECT test_util.expect_error(format($q$INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text) VALUES (%s, 99, 'Ý mới')$q$, :ch_loto),
  'MA405', 'V012: không thêm được ý chính vào KB đang dùng');
SELECT test_util.expect_error(format($q$DELETE FROM kb_chunks WHERE id = %s$q$, :ch_post),
  'MA405', 'V012: không xóa được đoạn của KB đang dùng');
SELECT test_util.expect_error(format($q$UPDATE kb_documents SET title = 'Đổi tên' WHERE id = %s$q$, :doc_cnc),
  'MA405', 'V012: không sửa được tài liệu của KB đang dùng');
SELECT test_util.expect_error(format($q$UPDATE kb_versions SET evidence_threshold = 0.5 WHERE version = %L$q$, :'kb'),
  'MA405', 'V012: ngưỡng bằng chứng của KB đang dùng bị khóa');
SELECT test_util.expect_error(format($q$INSERT INTO kb_version_documents (kb_version, document_id, doc_code) VALUES (%L, %s, 'MAN-CNC')$q$, :'kb', :doc_cnc2),
  'MA405', 'V012: không thêm tài liệu vào KB đang dùng');
SELECT test_util.expect_error(format($q$DELETE FROM kb_version_documents WHERE kb_version = %L$q$, :'kb'),
  'MA405', 'V012: không bớt tài liệu khỏi KB đang dùng');
UPDATE kb_documents SET approved_at = approved_at WHERE id = :doc_cnc;
SELECT test_util.ok(true, 'V012: thông tin duyệt của tài liệu vẫn cập nhật được');
UPDATE kb_chunks SET content = 'Bản nháp đã sửa' WHERE id = :ch_draft;
SELECT test_util.ok((SELECT content = 'Bản nháp đã sửa' FROM kb_chunks WHERE id = :ch_draft),
                    'V012: tài liệu nháp chưa thuộc KB nào vẫn sửa được');
-- Phiên bản đang dựng: thêm tài liệu được, nhưng tên sai hay rỗng thì không kích hoạt được.
INSERT INTO kb_versions (version, status, index_uri, evidence_threshold) VALUES ('kb-00000000', 'building', 'test', 0.3);
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256)
VALUES ('MAN-CNC', '2.1', 'Sổ tay bảo trì máy CNC (nháp 2)', 'kb/x', repeat('d', 64)) RETURNING id AS doc_cnc3 \gset
INSERT INTO kb_version_documents (kb_version, document_id, doc_code) VALUES ('kb-00000000', :doc_cnc2, 'MAN-CNC');
SELECT test_util.expect_error(format($q$
  INSERT INTO kb_version_documents (kb_version, document_id, doc_code) VALUES ('kb-00000000', %s, 'MAN-CNC')$q$, :doc_cnc3),
  '23505', 'một phiên bản KB không chứa hai phiên bản của cùng tài liệu');
SELECT test_util.expect_error($q$UPDATE kb_versions SET status = 'active', activated_at = now() WHERE version = 'kb-00000000'$q$,
  'MA423', 'V012: tên KB phải là mã băm nội dung mới kích hoạt được');
SELECT test_util.expect_error($q$INSERT INTO kb_versions (version, status, index_uri, evidence_threshold, activated_at)
  VALUES ('kb-11111111', 'active', 'test', 0.3, now())$q$,
  'MA423', 'V012: KB không có tài liệu không kích hoạt được');
SELECT test_util.expect_error(format($q$
  INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, llm_provider, llm_model, summary)
  VALUES ('sig:v012', 'GENERATED', %L, 'p3', 'openai_compat', 'qwen3.5:9b', 'x')$q$, :'kb'),
  '23514', 'V012: nội dung GENERATED mới phải ghi copilot_version, retrieval_version, gen_params');
SET ROLE maintai_worker;
SELECT test_util.ok(cardinality(fn_kb_version_problems(:'kb')) = 0, 'V012: worker gọi được hàm kiểm KB');
RESET ROLE;

SET ROLE maintai_analyst;
SELECT test_util.expect_error($q$SELECT phone_e164 FROM users$q$, '42501', 'analyst không đọc được users');
SELECT test_util.expect_error($q$SELECT * FROM otp_challenges$q$, '42501', 'analyst không đọc được OTP');
SELECT test_util.ok((SELECT count(*) >= 2 FROM v_alert_queue), 'analyst đọc được hàng đợi cảnh báo');
SELECT test_util.ok((SELECT count(*) = 47 FROM v_machine_overview), 'v_machine_overview có 47 máy demo');
SELECT test_util.ok((SELECT count(*) >= 1 FROM telemetry.ui_events), 'analyst đọc telemetry (giả danh)');
RESET ROLE;

SELECT test_util.ok((SELECT count(*) >= 5 FROM audit_log WHERE action IN ('alert.open', 'alert.transition')),
                    'mọi mở/chuyển trạng thái cảnh báo có audit_log');

\o
SELECT count(*) AS tests_passed FROM test_util.results;
ROLLBACK;
