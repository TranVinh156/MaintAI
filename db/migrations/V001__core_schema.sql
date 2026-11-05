-- =============================================================================
-- MaintAI — V001: lược đồ lõi (PostgreSQL 16)
--
-- Nguyên tắc (xem db/README.md):
--   * Chuẩn 3NF/BCNF mặc định. Mọi chỗ dư thừa có chủ đích đều được ghi chú
--     "[DENORM]" kèm cơ chế giữ nhất quán.
--   * Bảng sự kiện (alert_events, audit_log, ...) chỉ ghi thêm.
--   * Trạng thái cảnh báo chỉ đổi qua hàm fn_alert_* (một đường ghi duy nhất).
--   * Mọi mốc thời gian là timestamptz; mọi khoá thay thế là bigint identity.
-- =============================================================================
BEGIN;

CREATE SCHEMA IF NOT EXISTS telemetry;

-- -----------------------------------------------------------------------------
-- 0. Hàm tiện ích dùng chung
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Bảng % chỉ cho phép ghi thêm (%)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'MA405';
END $$;

-- Mã hiển thị kiểu "CB-0004": đệm 4 chữ số nhưng không cắt khi id >= 10000.
CREATE FUNCTION fn_display_code(p_prefix text, p_id bigint) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT p_prefix || '-' || CASE WHEN p_id < 10000 THEN lpad(p_id::text, 4, '0') ELSE p_id::text END
$$;

-- =============================================================================
-- 1. Bảng tra cứu (reference data)
-- =============================================================================
CREATE TABLE roles (
  code     text PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
  name_vi  text NOT NULL UNIQUE
);

CREATE TABLE areas (
  id    smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code  text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{1,8}$'),
  name  text NOT NULL UNIQUE
);

-- Lịch ca theo khu. end_time < start_time nghĩa là ca qua đêm.
CREATE TABLE shift_schedules (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  area_id      smallint NOT NULL REFERENCES areas,
  iso_weekday  smallint NOT NULL CHECK (iso_weekday BETWEEN 1 AND 7),
  start_time   time NOT NULL,
  end_time     time NOT NULL CHECK (end_time <> start_time),
  UNIQUE (area_id, iso_weekday, start_time)
);

-- Biến thể chất lượng sản phẩm của AI4I (L/M/H), là đặc trưng của model.
CREATE TABLE machine_types (
  code     char(1) PRIMARY KEY CHECK (code IN ('L', 'M', 'H')),
  name_vi  text NOT NULL
);

CREATE TABLE failure_types (
  code         text PRIMARY KEY CHECK (code IN ('TWF', 'HDF', 'PWF', 'OSF', 'RNF')),
  name_vi      text NOT NULL,
  description  text
);

-- Nhãn hiển thị và đơn vị của đặc trưng model (dùng cho giải thích SHAP).
CREATE TABLE feature_definitions (
  name        text PRIMARY KEY,
  label_vi    text NOT NULL,
  unit        text,
  is_derived  boolean NOT NULL
);

-- Luật của data contract (C2). Mức độ thuộc về luật, không thuộc về từng lỗi (3NF).
CREATE TABLE data_quality_rules (
  code            text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'),
  severity        text NOT NULL CHECK (severity IN ('SUSPECT', 'INVALID')),
  description_vi  text NOT NULL
);

CREATE TABLE alert_kinds (
  code             text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'),
  name_vi          text NOT NULL,
  ack_sla_seconds  integer NOT NULL CHECK (ack_sla_seconds > 0)
);

CREATE TABLE alert_statuses (
  code         text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'),
  name_vi      text NOT NULL,
  is_terminal  boolean NOT NULL,
  sort_order   smallint NOT NULL UNIQUE
);

-- Máy trạng thái của cảnh báo, ở dạng dữ liệu.
CREATE TABLE alert_status_transitions (
  from_status  text NOT NULL REFERENCES alert_statuses,
  to_status    text NOT NULL REFERENCES alert_statuses,
  actor_kind   text NOT NULL CHECK (actor_kind IN ('USER', 'SYSTEM')),
  PRIMARY KEY (from_status, to_status, actor_kind),
  CHECK (from_status <> to_status)
);

-- Ma trận RBAC 3.8 cho các chuyển trạng thái do người dùng thực hiện.
CREATE TABLE alert_transition_roles (
  from_status  text NOT NULL,
  to_status    text NOT NULL,
  actor_kind   text NOT NULL DEFAULT 'USER' CHECK (actor_kind = 'USER'),
  role_code    text NOT NULL REFERENCES roles,
  PRIMARY KEY (from_status, to_status, role_code),
  FOREIGN KEY (from_status, to_status, actor_kind) REFERENCES alert_status_transitions
);

-- =============================================================================
-- 2. Người dùng, xác thực
-- =============================================================================
CREATE TABLE users (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       text CHECK (username ~ '^[a-z0-9._-]{3,64}$'),
  full_name      text NOT NULL CHECK (btrim(full_name) <> ''),
  role_code      text NOT NULL REFERENCES roles,
  home_area_id   smallint REFERENCES areas,
  phone_e164     text UNIQUE CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash  text,
  pseudonym_id   uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,  -- dùng cho telemetry (G4)
  created_at     timestamptz NOT NULL DEFAULT now(),
  disabled_at    timestamptz,                                      -- NULL = đang hoạt động
  CHECK (username IS NOT NULL OR phone_e164 IS NOT NULL),
  CHECK (password_hash IS NOT NULL OR phone_e164 IS NOT NULL),     -- mật khẩu hoặc OTP
  CHECK (role_code <> 'technician' OR home_area_id IS NOT NULL)
);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));

CREATE TABLE otp_challenges (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        bigint NOT NULL REFERENCES users,
  code_hash      text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  attempt_count  smallint NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 10),
  consumed_at    timestamptz,
  CHECK (expires_at > created_at),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);
CREATE INDEX otp_challenges_user_recent ON otp_challenges (user_id, created_at DESC);

-- Mỗi key đúng một scope (nguyên tắc đặc quyền tối thiểu), nên scope là thuộc tính đơn.
CREATE TABLE api_keys (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  key_prefix  text NOT NULL UNIQUE CHECK (length(key_prefix) BETWEEN 6 AND 12),
  key_hash    text NOT NULL UNIQUE,
  scope       text NOT NULL CHECK (scope IN ('ingest')),
  created_by  bigint NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,
  revoked_at  timestamptz,
  CHECK (expires_at IS NULL OR expires_at > created_at)
);

-- =============================================================================
-- 3. Registry: model, policy, knowledge base
-- =============================================================================
CREATE TABLE model_versions (
  version              text PRIMARY KEY CHECK (version ~ '^maintai-ml-[0-9a-f]{8}$'),
  artifact_uri         text NOT NULL,
  artifact_sha256      char(64) NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  training_data_sha256 char(64) NOT NULL CHECK (training_data_sha256 ~ '^[0-9a-f]{64}$'),
  model_card           jsonb NOT NULL,
  -- Cột sinh từ model_card: không thể lệch với nguồn.
  algorithm            text GENERATED ALWAYS AS (model_card ->> 'selected_model') STORED,
  val_pr_auc           double precision
                       GENERATED ALWAYS AS ((model_card -> 'validation_metrics' ->> 'pr_auc')::double precision) STORED,
  -- [DENORM] Ảnh chụp giai đoạn hiện tại; lịch sử đầy đủ ở model_stage_events.
  stage                text NOT NULL DEFAULT 'staging' CHECK (stage IN ('staging', 'production', 'archived')),
  registered_by        bigint REFERENCES users,
  registered_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(model_card ->> 'model_version' = version, false))
);
CREATE UNIQUE INDEX model_versions_one_production ON model_versions (stage) WHERE stage = 'production';

CREATE TABLE model_stage_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_version  text NOT NULL REFERENCES model_versions,
  from_stage     text CHECK (from_stage IN ('staging', 'production', 'archived')),
  to_stage       text NOT NULL CHECK (to_stage IN ('staging', 'production', 'archived')),
  actor_user_id  bigint NOT NULL REFERENCES users,
  reason         text NOT NULL CHECK (btrim(reason) <> ''),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Ngưỡng tách khỏi model (commit 0927301). Đổi ngưỡng = phiên bản policy mới.
CREATE TABLE policy_versions (
  version          text PRIMARY KEY CHECK (version ~ '^maintai-policy-[0-9a-f]{8}$'),
  model_version    text NOT NULL REFERENCES model_versions,   -- derived_from
  threshold_watch  double precision NOT NULL,
  threshold_alert  double precision NOT NULL,
  derivation       jsonb NOT NULL DEFAULT '{}',               -- chỉ số validation tại ngưỡng
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'active', 'retired')),
  created_by       bigint NOT NULL REFERENCES users,
  created_at       timestamptz NOT NULL DEFAULT now(),
  approved_by      bigint REFERENCES users,
  approved_at      timestamptz,
  activated_at     timestamptz,
  UNIQUE (version, model_version),                            -- đích của FK tổ hợp từ predictions
  CHECK (0 < threshold_watch AND threshold_watch < threshold_alert AND threshold_alert < 1),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (status = 'draft' OR approved_by IS NOT NULL),        -- đổi ngưỡng cần duyệt
  CHECK (approved_by IS NULL OR approved_by <> created_by),   -- bốn mắt: không tự duyệt
  CHECK (status NOT IN ('active', 'retired') OR activated_at IS NOT NULL)
);
CREATE UNIQUE INDEX policy_versions_one_active ON policy_versions (status) WHERE status = 'active';

CREATE TABLE kb_documents (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_code        text NOT NULL CHECK (doc_code ~ '^MAN-[A-Z0-9-]+$'),
  doc_version     text NOT NULL CHECK (doc_version ~ '^[0-9]+\.[0-9]+$'),
  title           text NOT NULL,
  source_uri      text NOT NULL,
  content_sha256  char(64) NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  is_sample       boolean NOT NULL DEFAULT false,
  approved_by     bigint REFERENCES users,
  approved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_code, doc_version),
  UNIQUE (id, doc_code),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);

-- Tài liệu áp dụng cho loại máy nào. Không có dòng nào = áp dụng mọi loại.
CREATE TABLE kb_document_machine_types (
  document_id        bigint NOT NULL REFERENCES kb_documents,
  machine_type_code  char(1) NOT NULL REFERENCES machine_types,
  PRIMARY KEY (document_id, machine_type_code)
);

CREATE TABLE kb_chunks (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id   bigint NOT NULL REFERENCES kb_documents,
  section_code  text NOT NULL CHECK (section_code ~ '^S[0-9]+(\.[0-9]+)*$'),
  ordinal       smallint NOT NULL CHECK (ordinal > 0),
  heading       text NOT NULL,
  page_label    text,
  is_safety     boolean NOT NULL DEFAULT false,
  content       text NOT NULL CHECK (btrim(content) <> ''),
  UNIQUE (document_id, section_code),
  UNIQUE (document_id, ordinal),
  UNIQUE (id, document_id),            -- đích FK tổ hợp
  UNIQUE (id, document_id, is_safety)  -- đích FK tổ hợp: khối an toàn chỉ lấy từ đoạn an toàn
);

CREATE TABLE kb_chunk_key_points (
  chunk_id  bigint NOT NULL REFERENCES kb_chunks,
  ordinal   smallint NOT NULL CHECK (ordinal > 0),
  text      text NOT NULL CHECK (btrim(text) <> ''),
  PRIMARY KEY (chunk_id, ordinal)
);

CREATE TABLE kb_versions (
  version             text PRIMARY KEY CHECK (version ~ '^kb-[0-9A-Za-z._-]+$'),
  status              text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'active', 'archived')),
  index_uri           text NOT NULL,
  evidence_threshold  double precision NOT NULL CHECK (evidence_threshold > 0 AND evidence_threshold < 1),
  eval_metrics        jsonb NOT NULL DEFAULT '{}',
  created_at          timestamptz NOT NULL DEFAULT now(),
  activated_by        bigint REFERENCES users,
  activated_at        timestamptz,
  CHECK (status = 'building' OR activated_at IS NOT NULL)
);
CREATE UNIQUE INDEX kb_versions_one_active ON kb_versions (status) WHERE status = 'active';

-- Một phiên bản KB gồm những phiên bản tài liệu nào (N:M). Mỗi doc_code chỉ một phiên bản.
CREATE TABLE kb_version_documents (
  kb_version   text NOT NULL REFERENCES kb_versions,
  document_id  bigint NOT NULL,
  doc_code     text NOT NULL,
  PRIMARY KEY (kb_version, document_id),
  UNIQUE (kb_version, doc_code),
  FOREIGN KEY (document_id, doc_code) REFERENCES kb_documents (id, doc_code)
);

-- Bảng ánh xạ cố định cho khối an toàn (ADR-07). Trỏ theo mã logic để sống qua các phiên bản KB.
CREATE TABLE safety_block_rules (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_kind         text NOT NULL REFERENCES alert_kinds,
  failure_type_code  text REFERENCES failure_types,          -- NULL = mọi loại hỏng
  ordinal            smallint NOT NULL CHECK (ordinal > 0),
  doc_code           text NOT NULL,
  section_code       text NOT NULL,
  UNIQUE NULLS NOT DISTINCT (alert_kind, failure_type_code, ordinal)
);

-- =============================================================================
-- 4. Thiết bị và dữ liệu cảm biến (hot path)
-- =============================================================================
CREATE TABLE machines (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code               text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]+-[0-9]{2,}$'),
  area_id            smallint NOT NULL REFERENCES areas,
  machine_type_code  char(1) NOT NULL REFERENCES machine_types,
  commissioned_on    date,
  decommissioned_on  date,
  -- [DENORM] Ảnh chụp trạng thái hiện hành (C5 + watchdog). Lịch sử ở machine_status_events.
  -- Không suy ra được thuần tuý từ dữ liệu khác vì STALE phụ thuộc thời gian thực.
  status             text NOT NULL DEFAULT 'UNKNOWN'
                     CHECK (status IN ('NORMAL', 'WATCH', 'AT_RISK', 'DEGRADED', 'UNKNOWN', 'STALE')),
  status_changed_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (decommissioned_on IS NULL OR commissioned_on IS NULL OR decommissioned_on >= commissioned_on)
);

CREATE TABLE machine_status_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id  bigint NOT NULL REFERENCES machines,
  from_status text,
  to_status   text NOT NULL,
  reason      text NOT NULL,
  trace_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX machine_status_events_machine ON machine_status_events (machine_id, created_at DESC);

CREATE TABLE sensor_readings (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id            bigint NOT NULL REFERENCES machines,
  seq                   bigint NOT NULL CHECK (seq >= 0),
  trace_id              uuid NOT NULL UNIQUE,         -- sinh lúc ingest, gốc của chuỗi truy vết
  source_row_id         integer,                      -- UDI của AI4I khi phát lại
  measured_at           timestamptz,                  -- giờ thiết bị (có thể sai/thiếu)
  received_at           timestamptz NOT NULL DEFAULT now(),
  -- Giá trị đã phân tích theo data contract. NULL nếu trường lỗi.
  air_temp_k            double precision,
  process_temp_k        double precision,
  rotational_speed_rpm  integer,
  torque_nm             double precision,
  tool_wear_min         integer,
  -- [DENORM] Payload gốc, bất biến: bằng chứng cho bản ghi lỗi.
  raw                   jsonb NOT NULL,
  -- [DENORM] = mức nặng nhất trong reading_quality_issues; ghi một lần, bất biến.
  quality_status        text NOT NULL CHECK (quality_status IN ('VALID', 'SUSPECT', 'INVALID')),
  UNIQUE (machine_id, seq),                            -- idempotent at-least-once
  CHECK (quality_status = 'INVALID' OR (air_temp_k IS NOT NULL AND process_temp_k IS NOT NULL
         AND rotational_speed_rpm IS NOT NULL AND torque_nm IS NOT NULL AND tool_wear_min IS NOT NULL)),
  -- Chặn rò nhãn: payload phục vụ không được chứa cột nhãn của AI4I.
  CHECK (NOT (raw ?| ARRAY['Machine failure', 'TWF', 'HDF', 'PWF', 'OSF', 'RNF',
                           'machine_failure', 'twf', 'hdf', 'pwf', 'osf', 'rnf']))
);
CREATE INDEX sensor_readings_machine_recent ON sensor_readings (machine_id, received_at DESC);
CREATE INDEX sensor_readings_received_brin ON sensor_readings USING brin (received_at);
CREATE INDEX sensor_readings_source_row ON sensor_readings (source_row_id) WHERE source_row_id IS NOT NULL;

CREATE TABLE reading_quality_issues (
  reading_id  bigint NOT NULL REFERENCES sensor_readings,
  rule_code   text NOT NULL REFERENCES data_quality_rules,
  field_name  text,
  detail      text,
  PRIMARY KEY (reading_id, rule_code)
);
CREATE INDEX reading_quality_issues_rule ON reading_quality_issues (rule_code);

-- =============================================================================
-- 5. Dự đoán
-- =============================================================================
CREATE TABLE predictions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id      bigint NOT NULL REFERENCES sensor_readings,
  purpose         text NOT NULL DEFAULT 'SERVING' CHECK (purpose IN ('SERVING', 'RESCORE')),
  mode            text NOT NULL CHECK (mode IN ('ML', 'RULE_FALLBACK', 'ERROR')),
  -- [DENORM] policy -> model là phụ thuộc hàm; cột model_version được giữ cho FR-02
  -- và được FK tổ hợp bên dưới khoá chặt, nên không thể lệch với policy.
  model_version   text REFERENCES model_versions,
  policy_version  text REFERENCES policy_versions,
  risk_score      double precision CHECK (risk_score BETWEEN 0 AND 1),
  -- Quyết định thực tế (ngưỡng + doer-checker của luật), không suy ra được chỉ từ risk_score.
  alert_level     text NOT NULL CHECK (alert_level IN ('NORMAL', 'WATCH', 'INSPECT', 'UNRELIABLE')),
  rule_label      boolean,                    -- kết quả Rule Engine (shadow hoặc fallback)
  latency_ms      real CHECK (latency_ms >= 0),
  error_code      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (policy_version, model_version) REFERENCES policy_versions (version, model_version),
  CHECK (mode <> 'ML' OR (model_version IS NOT NULL AND policy_version IS NOT NULL AND risk_score IS NOT NULL)),
  CHECK (mode = 'ML' OR risk_score IS NULL),
  CHECK (mode <> 'RULE_FALLBACK' OR rule_label IS NOT NULL),
  CHECK (mode <> 'ERROR' OR (alert_level = 'UNRELIABLE' AND error_code IS NOT NULL))
);
-- Mỗi bản ghi đúng một dự đoán phục vụ; chấm lại sau rollback dùng purpose = RESCORE.
CREATE UNIQUE INDEX predictions_one_serving ON predictions (reading_id) WHERE purpose = 'SERVING';
CREATE INDEX predictions_model_time ON predictions (model_version, created_at);

CREATE TABLE prediction_failure_type_scores (
  prediction_id      bigint NOT NULL REFERENCES predictions,
  failure_type_code  text NOT NULL REFERENCES failure_types,
  score              double precision NOT NULL CHECK (score BETWEEN 0 AND 1),
  PRIMARY KEY (prediction_id, failure_type_code)
);

-- SHAP top-3 (chỉ cho bản ghi vượt ngưỡng WATCH).
CREATE TABLE prediction_explanations (
  prediction_id  bigint NOT NULL REFERENCES predictions,
  rank           smallint NOT NULL CHECK (rank BETWEEN 1 AND 3),
  feature_name   text NOT NULL REFERENCES feature_definitions,
  feature_value  double precision NOT NULL,
  shap_value     double precision NOT NULL,
  PRIMARY KEY (prediction_id, rank),
  UNIQUE (prediction_id, feature_name)
);

CREATE TABLE prediction_rule_hits (
  prediction_id      bigint NOT NULL REFERENCES predictions,
  failure_type_code  text NOT NULL REFERENCES failure_types,
  PRIMARY KEY (prediction_id, failure_type_code)
);

-- =============================================================================
-- 6. Cảnh báo
-- =============================================================================
CREATE TABLE alerts (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                text GENERATED ALWAYS AS (fn_display_code('CB', id)) STORED UNIQUE,
  machine_id          bigint NOT NULL REFERENCES machines,
  kind                text NOT NULL REFERENCES alert_kinds,
  source              text NOT NULL CHECK (source IN ('ML', 'RULE', 'SYSTEM')),
  failure_type_code   text REFERENCES failure_types,       -- loại hỏng xác định lúc mở
  trigger_reading_id  bigint REFERENCES sensor_readings,   -- bản ghi đã mở cảnh báo
  opened_at           timestamptz NOT NULL DEFAULT now(),
  -- [DENORM] Ảnh chụp trạng thái; nguồn sự thật là alert_events. Hai nơi chỉ được ghi
  -- cùng nhau trong fn_alert_open / fn_alert_transition (vai trò app không có UPDATE).
  status              text NOT NULL DEFAULT 'OPEN' REFERENCES alert_statuses,
  outcome             text CHECK (outcome IN ('DETECTED_AND_FIXED', 'NO_ABNORMALITY', 'NOT_CHECKED')),
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),   -- optimistic locking
  UNIQUE (id, machine_id),                                               -- đích FK tổ hợp
  CHECK (kind NOT IN ('FAILURE_RISK', 'DATA_QUALITY') OR trigger_reading_id IS NOT NULL),
  CHECK (kind <> 'FAILURE_RISK' OR source IN ('ML', 'RULE')),
  -- ADR-13: chỉ "kiểm tra kỹ, không thấy bất thường" mới là FALSE_ALARM.
  -- coalesce(..., false): CHECK coi NULL là đạt, nên phải ép "thiếu outcome" thành vi phạm.
  CHECK (CASE status
           WHEN 'FALSE_ALARM' THEN coalesce(outcome = 'NO_ABNORMALITY', false)
           WHEN 'RESOLVED'    THEN coalesce(outcome IN ('DETECTED_AND_FIXED', 'NOT_CHECKED'), false)
           ELSE outcome IS NULL END)
);
-- Khử trùng: tối đa một cảnh báo đang mở cho mỗi (máy, loại).
CREATE UNIQUE INDEX alerts_one_open_per_machine_kind
  ON alerts (machine_id, kind) WHERE status NOT IN ('RESOLVED', 'FALSE_ALARM');
CREATE INDEX alerts_open_queue ON alerts (opened_at) WHERE status NOT IN ('RESOLVED', 'FALSE_ALARM');
CREATE INDEX alerts_machine_time ON alerts (machine_id, opened_at DESC);

-- Các bản ghi vượt ngưỡng lặp lại được gộp vào cảnh báo đang mở.
-- hit_count / peak_risk KHÔNG lưu trên alerts: tính từ bảng này (v_alert_stats).
-- Nhờ vậy hot path không UPDATE dòng alerts, không tranh chấp với ACK của người.
CREATE TABLE alert_repeat_hits (
  alert_id    bigint NOT NULL REFERENCES alerts,
  reading_id  bigint NOT NULL REFERENCES sensor_readings,
  PRIMARY KEY (alert_id, reading_id)
);
CREATE INDEX alert_repeat_hits_reading ON alert_repeat_hits (reading_id);

CREATE TABLE alert_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_id       bigint NOT NULL REFERENCES alerts,
  from_status    text,
  to_status      text NOT NULL REFERENCES alert_statuses,
  actor_kind     text NOT NULL CHECK (actor_kind IN ('USER', 'SYSTEM')),
  actor_user_id  bigint REFERENCES users,
  note           text,
  trace_id       uuid NOT NULL,             -- trace của request gây ra chuyển trạng thái
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (from_status, to_status, actor_kind) REFERENCES alert_status_transitions,
  CHECK (from_status IS NOT NULL OR (to_status = 'OPEN' AND actor_kind = 'SYSTEM')),
  CHECK ((actor_kind = 'USER') = (actor_user_id IS NOT NULL))
);
CREATE INDEX alert_events_alert ON alert_events (alert_id, created_at);
CREATE TRIGGER alert_events_append_only BEFORE UPDATE OR DELETE ON alert_events
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();

-- =============================================================================
-- 7. Copilot: brief
--   brief_contents = nội dung sinh ra (đơn vị được cache, khoá cache_key)
--   briefs         = một job/yêu cầu brief cho một cảnh báo, trỏ tới nội dung
-- =============================================================================
CREATE TABLE brief_contents (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cache_key       text NOT NULL UNIQUE,  -- chữ ký cảnh báo + kb_version + prompt_version + model
  kind            text NOT NULL CHECK (kind IN ('GENERATED', 'STATIC_FALLBACK')),
  kb_version      text NOT NULL REFERENCES kb_versions,
  prompt_version  text NOT NULL,
  llm_provider    text CHECK (llm_provider IN ('openai_compat', 'anthropic', 'offline')),
  llm_model       text,
  summary         text,
  tokens_in       integer CHECK (tokens_in >= 0),
  tokens_out      integer CHECK (tokens_out >= 0),
  generation_ms   integer CHECK (generation_ms >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, kb_version),
  CHECK (kind <> 'GENERATED' OR (llm_provider IS NOT NULL AND llm_model IS NOT NULL))
);

-- Top-k đoạn truy xuất được (đầu vào của prompt). Đoạn phải thuộc đúng phiên bản KB của nội dung.
CREATE TABLE brief_retrievals (
  content_id   bigint NOT NULL,
  kb_version   text NOT NULL,
  rank         smallint NOT NULL CHECK (rank BETWEEN 1 AND 20),
  document_id  bigint NOT NULL,
  chunk_id     bigint NOT NULL,
  bm25_score   double precision,
  vector_score double precision,
  rrf_score    double precision NOT NULL,
  PRIMARY KEY (content_id, rank),
  UNIQUE (content_id, chunk_id),
  FOREIGN KEY (content_id, kb_version) REFERENCES brief_contents (id, kb_version),
  FOREIGN KEY (kb_version, document_id) REFERENCES kb_version_documents (kb_version, document_id),
  FOREIGN KEY (chunk_id, document_id) REFERENCES kb_chunks (id, document_id)
);

CREATE TABLE brief_items (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  content_id         bigint NOT NULL REFERENCES brief_contents,
  ordinal            smallint NOT NULL CHECK (ordinal > 0),
  kind               text NOT NULL CHECK (kind IN ('STEP', 'UNCERTAINTY')),
  title              text NOT NULL,
  body               text NOT NULL,
  guardrail_verdict  text NOT NULL CHECK (guardrail_verdict IN ('ACCEPTED', 'REJECTED')),
  guardrail_reason   text,
  UNIQUE (content_id, ordinal),
  UNIQUE (id, content_id),
  CHECK (guardrail_verdict = 'ACCEPTED' OR guardrail_reason IS NOT NULL)
);

-- Trích dẫn chỉ được trỏ tới đoạn nằm trong top-k của chính nội dung đó (guardrail ở mức DB).
CREATE TABLE brief_item_citations (
  brief_item_id  bigint NOT NULL,
  content_id     bigint NOT NULL,
  chunk_id       bigint NOT NULL,
  PRIMARY KEY (brief_item_id, chunk_id),
  FOREIGN KEY (brief_item_id, content_id) REFERENCES brief_items (id, content_id),
  FOREIGN KEY (content_id, chunk_id) REFERENCES brief_retrievals (content_id, chunk_id)
);

-- Khối an toàn: nguyên văn từ đoạn is_safety của đúng phiên bản KB. LLM không sinh phần này.
CREATE TABLE brief_safety_chunks (
  content_id   bigint NOT NULL,
  kb_version   text NOT NULL,
  ordinal      smallint NOT NULL CHECK (ordinal > 0),
  document_id  bigint NOT NULL,
  chunk_id     bigint NOT NULL,
  is_safety    boolean NOT NULL DEFAULT true CHECK (is_safety),
  PRIMARY KEY (content_id, ordinal),
  UNIQUE (content_id, chunk_id),
  FOREIGN KEY (content_id, kb_version) REFERENCES brief_contents (id, kb_version),
  FOREIGN KEY (kb_version, document_id) REFERENCES kb_version_documents (kb_version, document_id),
  FOREIGN KEY (chunk_id, document_id, is_safety) REFERENCES kb_chunks (id, document_id, is_safety)
);

CREATE TABLE briefs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_id       bigint NOT NULL REFERENCES alerts,
  status         text NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING', 'GENERATING', 'READY', 'INSUFFICIENT_EVIDENCE', 'FALLBACK', 'ERROR')),
  content_id     bigint REFERENCES brief_contents,
  attempt_count  smallint NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  requested_by   bigint REFERENCES users,               -- NULL = tự động khi mở cảnh báo
  requested_at   timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  completed_at   timestamptz,
  error_message  text,
  UNIQUE (id, content_id),
  CHECK ((status IN ('READY', 'FALLBACK')) = (content_id IS NOT NULL)),
  CHECK ((status IN ('READY', 'INSUFFICIENT_EVIDENCE', 'FALLBACK', 'ERROR')) = (completed_at IS NOT NULL)),
  CHECK (status <> 'ERROR' OR error_message IS NOT NULL)
);
-- Mỗi cảnh báo tối đa một job đang chạy (khử trùng job_id = alert_id).
CREATE UNIQUE INDEX briefs_one_inflight_per_alert ON briefs (alert_id) WHERE status IN ('PENDING', 'GENERATING');
CREATE INDEX briefs_alert ON briefs (alert_id, requested_at DESC);
CREATE INDEX briefs_inflight ON briefs (status, started_at) WHERE status IN ('PENDING', 'GENERATING');

CREATE TABLE brief_feedback (
  brief_id       bigint NOT NULL,
  content_id     bigint NOT NULL,
  brief_item_id  bigint NOT NULL,
  user_id        bigint NOT NULL REFERENCES users,
  decision       text CHECK (decision IN ('ACCEPTED', 'REJECTED')),   -- NULL = chỉ ghi chú
  note           text,
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brief_id, brief_item_id, user_id),
  -- Mục được phản hồi phải thuộc đúng nội dung mà brief đó hiển thị.
  FOREIGN KEY (brief_id, content_id) REFERENCES briefs (id, content_id),
  FOREIGN KEY (brief_item_id, content_id) REFERENCES brief_items (id, content_id),
  CHECK (decision IS NOT NULL OR nullif(btrim(note), '') IS NOT NULL)
);

-- =============================================================================
-- 8. CMMS-lite (C8)
-- =============================================================================
CREATE TABLE checklist_templates (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code               text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]+$'),
  title              text NOT NULL,
  failure_type_code  text REFERENCES failure_types,   -- NULL = dùng chung
  created_at         timestamptz NOT NULL DEFAULT now(),
  retired_at         timestamptz
);

CREATE TABLE checklist_template_items (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  template_id  integer NOT NULL REFERENCES checklist_templates,
  ordinal      smallint NOT NULL CHECK (ordinal > 0),
  label        text NOT NULL CHECK (btrim(label) <> ''),
  UNIQUE (template_id, ordinal)
);

CREATE TABLE pm_plans (
  id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id             bigint NOT NULL REFERENCES machines,
  checklist_template_id  integer NOT NULL REFERENCES checklist_templates,
  title                  text NOT NULL,
  interval_days          integer NOT NULL CHECK (interval_days > 0),
  starts_on              date NOT NULL,
  retired_at             timestamptz,
  created_by             bigint NOT NULL REFERENCES users,
  created_at             timestamptz NOT NULL DEFAULT now()
  -- next_due_on không lưu: = starts_on hoặc lần PM gần nhất + interval_days (v_pm_due).
);

CREATE TABLE work_orders (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code              text GENERATED ALWAYS AS (fn_display_code('CV', id)) STORED UNIQUE,
  origin            text NOT NULL CHECK (origin IN ('ALERT', 'PM', 'MANUAL')),
  alert_id          bigint,
  pm_plan_id        integer REFERENCES pm_plans,
  -- [DENORM] alert -> machine là phụ thuộc hàm; cột này cần cho lệnh PM/thủ công (không có
  -- alert) và được FK tổ hợp (alert_id, machine_id) khoá để không thể lệch máy của cảnh báo.
  machine_id        bigint NOT NULL REFERENCES machines,
  assigned_area_id  smallint NOT NULL REFERENCES areas,   -- đội/khu được giao (có thể khác khu của máy)
  assignee_user_id  bigint REFERENCES users,               -- KTV bấm tiếp nhận
  title             text NOT NULL CHECK (btrim(title) <> ''),
  instructions      text,
  status            text NOT NULL DEFAULT 'PENDING_ACCEPT'
                    CHECK (status IN ('PENDING_ACCEPT', 'IN_PROGRESS', 'DONE', 'FALSE_ALARM', 'CANCELLED')),
  result_note       text,
  created_by        bigint REFERENCES users,               -- NULL = sinh tự động (PM)
  created_at        timestamptz NOT NULL DEFAULT now(),
  accepted_at       timestamptz,
  completed_at      timestamptz,
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (alert_id, machine_id) REFERENCES alerts (id, machine_id),
  CHECK ((origin = 'ALERT') = (alert_id IS NOT NULL)),
  CHECK ((origin = 'PM') = (pm_plan_id IS NOT NULL)),
  CHECK (origin = 'PM' OR created_by IS NOT NULL),
  CHECK (status IN ('PENDING_ACCEPT', 'CANCELLED') OR (assignee_user_id IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK ((status IN ('DONE', 'FALSE_ALARM', 'CANCELLED')) = (completed_at IS NOT NULL)),
  CHECK (status NOT IN ('DONE', 'FALSE_ALARM') OR nullif(btrim(result_note), '') IS NOT NULL)
);
CREATE UNIQUE INDEX work_orders_one_active_per_alert
  ON work_orders (alert_id) WHERE alert_id IS NOT NULL AND status IN ('PENDING_ACCEPT', 'IN_PROGRESS');
CREATE INDEX work_orders_area_queue ON work_orders (assigned_area_id, status, created_at);
CREATE INDEX work_orders_pm ON work_orders (pm_plan_id, created_at DESC) WHERE pm_plan_id IS NOT NULL;

-- label là ảnh chụp tại thời điểm giao việc: mẫu checklist có thể sửa sau,
-- nhưng lệnh đã giao phải giữ đúng nội dung đã giao (dữ liệu lịch sử, không phải dư thừa).
CREATE TABLE work_order_items (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id     bigint NOT NULL REFERENCES work_orders,
  ordinal           smallint NOT NULL CHECK (ordinal > 0),
  template_item_id  integer REFERENCES checklist_template_items,
  label             text NOT NULL CHECK (btrim(label) <> ''),
  completed_by      bigint REFERENCES users,
  completed_at      timestamptz,
  UNIQUE (work_order_id, ordinal),
  UNIQUE (work_order_id, template_item_id),
  CHECK ((completed_by IS NULL) = (completed_at IS NULL))
);

CREATE TABLE spare_parts (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku        text NOT NULL UNIQUE,
  name       text NOT NULL,
  unit       text NOT NULL,
  min_stock  numeric(12, 2) NOT NULL DEFAULT 0 CHECK (min_stock >= 0)
  -- tồn kho không lưu: = SUM(spare_part_movements.qty_delta) (v_spare_part_stock).
);

CREATE TABLE spare_part_movements (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spare_part_id  integer NOT NULL REFERENCES spare_parts,
  qty_delta      numeric(12, 2) NOT NULL CHECK (qty_delta <> 0),
  reason         text NOT NULL CHECK (reason IN ('RECEIPT', 'ISSUE', 'ADJUSTMENT')),
  work_order_id  bigint REFERENCES work_orders,
  actor_user_id  bigint NOT NULL REFERENCES users,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (reason <> 'ISSUE' OR (qty_delta < 0 AND work_order_id IS NOT NULL)),
  CHECK (reason <> 'RECEIPT' OR qty_delta > 0)
);
CREATE INDEX spare_part_movements_part ON spare_part_movements (spare_part_id);
CREATE TRIGGER spare_part_movements_append_only BEFORE UPDATE OR DELETE ON spare_part_movements
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();

-- =============================================================================
-- 9. Vận hành: sự cố, audit
-- =============================================================================
CREATE TABLE incidents (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category     text NOT NULL CHECK (category IN ('SYSTEM_ERROR', 'WRONG_GUIDANCE', 'DATA_ISSUE', 'OTHER')),
  reported_by  bigint NOT NULL REFERENCES users,
  alert_id     bigint REFERENCES alerts,
  brief_id     bigint REFERENCES briefs,
  description  text NOT NULL CHECK (btrim(description) <> ''),
  status       text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'INVESTIGATING', 'CLOSED')),
  resolution   text,
  closed_by    bigint REFERENCES users,
  closed_at    timestamptz,
  trace_id     uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL)),
  CHECK (status <> 'CLOSED' OR (closed_by IS NOT NULL AND resolution IS NOT NULL))
);

CREATE TABLE audit_log (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  actor_kind        text NOT NULL CHECK (actor_kind IN ('USER', 'API_KEY', 'SYSTEM', 'CLI')),
  actor_user_id     bigint REFERENCES users,
  actor_api_key_id  bigint REFERENCES api_keys,
  action            text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),   -- vd. alert.transition
  object_type       text NOT NULL,
  object_id         text NOT NULL,
  trace_id          uuid,
  details           jsonb NOT NULL DEFAULT '{}',
  CHECK (actor_kind <> 'USER' OR actor_user_id IS NOT NULL),
  CHECK (actor_kind <> 'API_KEY' OR actor_api_key_id IS NOT NULL)
);
CREATE INDEX audit_log_trace ON audit_log (trace_id) WHERE trace_id IS NOT NULL;
CREATE INDEX audit_log_object ON audit_log (object_type, object_id);
CREATE INDEX audit_log_time_brin ON audit_log USING brin (occurred_at);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation();

-- =============================================================================
-- 10. Telemetry người dùng (ADR-17) — schema riêng, mã giả danh
-- =============================================================================
CREATE TABLE telemetry.ui_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_pseudonym   uuid NOT NULL REFERENCES users (pseudonym_id),
  copilot_enabled  boolean NOT NULL,
  started_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE TABLE telemetry.ui_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id  uuid NOT NULL REFERENCES telemetry.ui_sessions,
  event_type  text NOT NULL CHECK (event_type IN
              ('alert_rendered', 'alert_opened', 'brief_viewed', 'citation_opened', 'outcome_submitted')),
  alert_id    bigint REFERENCES alerts,
  brief_id    bigint REFERENCES briefs,
  trace_id    uuid,
  client_ts   timestamptz NOT NULL,
  server_ts   timestamptz NOT NULL DEFAULT now(),
  CHECK (event_type NOT IN ('alert_rendered', 'alert_opened', 'outcome_submitted') OR alert_id IS NOT NULL),
  CHECK (event_type NOT IN ('brief_viewed', 'citation_opened') OR brief_id IS NOT NULL)
);
CREATE INDEX ui_events_alert ON telemetry.ui_events (alert_id, event_type) WHERE alert_id IS NOT NULL;
CREATE INDEX ui_events_server_ts_brin ON telemetry.ui_events USING brin (server_ts);

-- =============================================================================
-- 11. Đường ghi duy nhất cho trạng thái (SECURITY DEFINER)
-- Mã lỗi riêng: MA401 người dùng không hợp lệ, MA403 vai trò không được phép,
-- MA409 version cũ (optimistic locking), MA422 chuyển trạng thái không hợp lệ.
-- =============================================================================
CREATE FUNCTION fn_alert_open(
  p_machine_id    bigint,
  p_kind          text,
  p_source        text,
  p_failure_type  text,
  p_reading_id    bigint,
  p_trace_id      uuid
) RETURNS TABLE (alert_id bigint, is_new boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id bigint;
  v_trigger bigint;
BEGIN
  FOR i IN 1..3 LOOP
    INSERT INTO alerts (machine_id, kind, source, failure_type_code, trigger_reading_id)
    VALUES (p_machine_id, p_kind, p_source, p_failure_type, p_reading_id)
    ON CONFLICT (machine_id, kind) WHERE status NOT IN ('RESOLVED', 'FALSE_ALARM') DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NOT NULL THEN
      INSERT INTO alert_events (alert_id, from_status, to_status, actor_kind, trace_id)
      VALUES (v_id, NULL, 'OPEN', 'SYSTEM', p_trace_id);
      INSERT INTO audit_log (actor_kind, action, object_type, object_id, trace_id, details)
      VALUES ('SYSTEM', 'alert.open', 'alert', v_id::text, p_trace_id,
              jsonb_build_object('machine_id', p_machine_id, 'kind', p_kind, 'source', p_source));
      RETURN QUERY SELECT v_id, true;
      RETURN;
    END IF;

    -- Đã có cảnh báo đang mở: gộp vào (khử trùng).
    SELECT a.id, a.trigger_reading_id INTO v_id, v_trigger
    FROM alerts a
    WHERE a.machine_id = p_machine_id AND a.kind = p_kind
      AND a.status NOT IN ('RESOLVED', 'FALSE_ALARM');

    IF v_id IS NOT NULL THEN
      IF p_reading_id IS NOT NULL AND p_reading_id IS DISTINCT FROM v_trigger THEN
        INSERT INTO alert_repeat_hits (alert_id, reading_id)
        VALUES (v_id, p_reading_id) ON CONFLICT DO NOTHING;
      END IF;
      RETURN QUERY SELECT v_id, false;
      RETURN;
    END IF;
    -- Cảnh báo vừa bị đóng giữa hai câu lệnh: thử lại.
  END LOOP;
  RAISE EXCEPTION 'Không mở được cảnh báo cho máy % sau 3 lần thử', p_machine_id USING ERRCODE = '40001';
END $$;

CREATE FUNCTION fn_alert_transition(
  p_alert_id          bigint,
  p_expected_version  integer,
  p_to_status         text,
  p_actor_user_id     bigint,      -- NULL = hệ thống (vd. chuyển cấp quá hạn ACK)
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
  IF a.version <> p_expected_version THEN
    RAISE EXCEPTION 'Cảnh báo % đã được cập nhật (version % ≠ %)', a.code, a.version, p_expected_version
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

CREATE FUNCTION fn_machine_set_status(
  p_machine_id  bigint,
  p_to_status   text,
  p_reason      text,
  p_trace_id    uuid DEFAULT NULL
) RETURNS boolean   -- true nếu trạng thái thực sự đổi
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_from text;
BEGIN
  SELECT status INTO v_from FROM machines WHERE id = p_machine_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Máy % không tồn tại', p_machine_id USING ERRCODE = 'no_data_found';
  END IF;
  IF v_from = p_to_status THEN
    RETURN false;
  END IF;
  UPDATE machines SET status = p_to_status, status_changed_at = now() WHERE id = p_machine_id;
  INSERT INTO machine_status_events (machine_id, from_status, to_status, reason, trace_id)
  VALUES (p_machine_id, v_from, p_to_status, p_reason, p_trace_id);
  RETURN true;
END $$;

-- Máy có đang trong ca làm việc không (giờ địa phương của xưởng).
CREATE FUNCTION fn_area_in_shift(p_area_id smallint, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE AS $$
  WITH t AS (
    SELECT (p_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::time AS tod,
           extract(isodow FROM p_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::int AS dow
  )
  SELECT EXISTS (
    SELECT 1 FROM shift_schedules s, t
    WHERE s.area_id = p_area_id AND (
         (s.start_time < s.end_time AND s.iso_weekday = t.dow AND t.tod >= s.start_time AND t.tod < s.end_time)
      OR (s.start_time > s.end_time AND (
            (s.iso_weekday = t.dow AND t.tod >= s.start_time)
         OR (s.iso_weekday % 7 + 1 = t.dow AND t.tod < s.end_time))))
  )
$$;

-- =============================================================================
-- 12. View: các giá trị suy ra (thay cho cột dư thừa)
-- =============================================================================
CREATE VIEW v_kb_chunk_refs AS
SELECT c.id AS chunk_id, d.id AS document_id,
       d.doc_code || '@' || d.doc_version || '#' || c.section_code AS ref,
       d.title AS document_title, d.doc_version, c.section_code, c.heading, c.page_label,
       c.is_safety, d.is_sample
FROM kb_chunks c JOIN kb_documents d ON d.id = c.document_id;

-- Mọi bản ghi gắn với cảnh báo: bản ghi mở + các lần lặp, kèm dự đoán phục vụ.
CREATE VIEW v_alert_hits AS
SELECT a.id AS alert_id, h.reading_id, h.is_trigger, r.received_at, p.id AS prediction_id, p.risk_score
FROM alerts a
CROSS JOIN LATERAL (
  SELECT a.trigger_reading_id AS reading_id, true AS is_trigger WHERE a.trigger_reading_id IS NOT NULL
  UNION ALL
  SELECT ah.reading_id, false FROM alert_repeat_hits ah WHERE ah.alert_id = a.id
) h
JOIN sensor_readings r ON r.id = h.reading_id
LEFT JOIN predictions p ON p.reading_id = h.reading_id AND p.purpose = 'SERVING';

CREATE VIEW v_alert_stats AS
SELECT alert_id, count(*)::int AS hit_count, max(risk_score) AS peak_risk, max(received_at) AS last_hit_at
FROM v_alert_hits GROUP BY alert_id;

-- Hàng đợi cảnh báo (khớp kiểu Alert của FE).
CREATE VIEW v_alert_queue AS
SELECT a.id, a.code, a.machine_id, m.code AS machine_code, ar.name AS area_name,
       a.kind, ak.name_vi AS kind_name, a.source, a.status, st.name_vi AS status_name, st.is_terminal,
       a.failure_type_code, ft.name_vi AS failure_type_name, a.outcome, a.opened_at,
       coalesce(s.hit_count, 0) AS hit_count, s.peak_risk, s.last_hit_at,
       (a.status = 'OPEN' AND now() > a.opened_at + make_interval(secs => ak.ack_sla_seconds)) AS ack_overdue,
       wo.code AS work_order_code, wo.assigned_area_name,
       coalesce(cf.cause_factors, '[]'::jsonb) AS cause_factors,
       a.version
FROM alerts a
JOIN machines m        ON m.id = a.machine_id
JOIN areas ar          ON ar.id = m.area_id
JOIN alert_kinds ak    ON ak.code = a.kind
JOIN alert_statuses st ON st.code = a.status
LEFT JOIN failure_types ft ON ft.code = a.failure_type_code
LEFT JOIN v_alert_stats s  ON s.alert_id = a.id
LEFT JOIN LATERAL (
  SELECT w.code, wa.name AS assigned_area_name
  FROM work_orders w JOIN areas wa ON wa.id = w.assigned_area_id
  WHERE w.alert_id = a.id ORDER BY w.created_at DESC, w.id DESC LIMIT 1
) wo ON true
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('feature', e.feature_name, 'label', fd.label_vi, 'unit', fd.unit,
                                      'value', e.feature_value, 'shap', e.shap_value) ORDER BY e.rank) AS cause_factors
  FROM predictions p
  JOIN prediction_explanations e ON e.prediction_id = p.id
  JOIN feature_definitions fd    ON fd.name = e.feature_name
  WHERE p.reading_id = a.trigger_reading_id AND p.purpose = 'SERVING'
) cf ON true;

-- Tổng quan máy (khớp kiểu Machine của FE).
CREATE VIEW v_machine_overview AS
SELECT m.id, m.code, m.area_id, ar.name AS area_name, m.machine_type_code, m.status, m.status_changed_at,
       fn_area_in_shift(m.area_id, now()) AS in_shift,
       lr.id AS last_reading_id, lr.received_at AS last_seen_at, lr.quality_status,
       lr.air_temp_k, lr.process_temp_k, lr.rotational_speed_rpm, lr.torque_nm, lr.tool_wear_min,
       lp.mode AS prediction_mode, lp.risk_score, lp.alert_level, lp.model_version, lp.policy_version,
       top_ft.failure_type_code AS top_failure_type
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

-- Nhãn sinh ra khi đóng cảnh báo (ADR-13): 1, 0 hoặc không nhãn.
CREATE VIEW v_feedback_labels AS
SELECT a.id AS alert_id, a.code AS alert_code, a.machine_id, r.id AS reading_id, r.source_row_id,
       p.model_version, p.policy_version, a.outcome,
       CASE a.outcome WHEN 'DETECTED_AND_FIXED' THEN 1 WHEN 'NO_ABNORMALITY' THEN 0 END AS label,
       ce.created_at AS closed_at, ce.actor_user_id AS closed_by
FROM alerts a
JOIN sensor_readings r ON r.id = a.trigger_reading_id
LEFT JOIN predictions p ON p.reading_id = r.id AND p.purpose = 'SERVING'
JOIN LATERAL (
  SELECT e.created_at, e.actor_user_id FROM alert_events e
  WHERE e.alert_id = a.id AND e.to_status = a.status ORDER BY e.created_at DESC, e.id DESC LIMIT 1
) ce ON true
WHERE a.kind = 'FAILURE_RISK' AND a.status IN ('RESOLVED', 'FALSE_ALARM');

-- Nội dung brief để hiển thị (khớp MaintenanceRecommendation/Reference của FE).
CREATE VIEW v_brief_display_items AS
SELECT b.id AS brief_id, b.alert_id, b.status AS brief_status, i.id AS item_id, i.ordinal, i.kind,
       i.title, i.body, ref.chunk_id, ref.ref AS citation_ref, ref.document_title, ref.doc_version,
       ref.section_code, ref.heading, ref.page_label, ref.is_sample
FROM briefs b
JOIN brief_items i ON i.content_id = b.content_id AND i.guardrail_verdict = 'ACCEPTED'
LEFT JOIN brief_item_citations c ON c.brief_item_id = i.id
LEFT JOIN v_kb_chunk_refs ref ON ref.chunk_id = c.chunk_id;

CREATE VIEW v_spare_part_stock AS
SELECT sp.id, sp.sku, sp.name, sp.unit, sp.min_stock,
       coalesce(sum(mv.qty_delta), 0) AS on_hand,
       coalesce(sum(mv.qty_delta), 0) < sp.min_stock AS below_min
FROM spare_parts sp LEFT JOIN spare_part_movements mv ON mv.spare_part_id = sp.id
GROUP BY sp.id;

CREATE VIEW v_pm_due AS
SELECT p.id AS pm_plan_id, p.machine_id, p.title, p.interval_days, last_wo.created_at AS last_generated_at,
       CASE WHEN last_wo.created_at IS NULL THEN p.starts_on
            ELSE ((last_wo.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + p.interval_days) END AS next_due_on
FROM pm_plans p
LEFT JOIN LATERAL (
  SELECT w.created_at FROM work_orders w WHERE w.pm_plan_id = p.id ORDER BY w.created_at DESC LIMIT 1
) last_wo ON true
WHERE p.retired_at IS NULL;

COMMIT;
