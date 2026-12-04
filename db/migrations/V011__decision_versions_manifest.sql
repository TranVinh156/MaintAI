-- MaintAI — V011: phiên bản quyết định hybrid và niêm phong gói mô hình (Ch. 24 Versioning)
--
-- Backend là nơi quyết định mức cảnh báo (phương án (a)): nạp cấu hình hybrid từ database như policy ngưỡng,
-- để luật vẫn chạy khi dịch vụ ML lỗi. Từ V011:
--   * decision_versions: cấu hình hybrid (ml/src/hybrid.py, hybrid.json): luật lõi nâng INSPECT, tầng WATCH cho
--     cửa sổ mòn dao với cổng điểm ML. Thuộc đúng một policy (FK tổ hợp), tối đa một quyết định active,
--     bốn mắt như policy. rules_version là bộ tham số luật mà cổng TWF được chọn trên đó; backend chỉ áp quyết
--     định khi RuleEngine.RULES_VERSION trùng (HotPathService). Đăng ký bằng ml/tools/register_model.py.
--   * predictions.decision_version, predictions.alert_source: dự đoán nào do quyết định nào và nhánh nào (ML,
--     RULE = luật lõi, RULE_TWF = tầng mòn dao) cho ra mức cảnh báo. Trước V011 hai cột này NULL.
--   * model_versions.manifest_sha256, manifest: niêm phong MANIFEST.json của gói (ml/src/manifest.py). NULL ở
--     hàng đăng ký trước V011; register_model.py bổ sung một lần, sau đó không đổi được.
--   * fn_registry_identity_immutable: nội dung đã đăng ký của model, policy và quyết định không sửa được, chỉ
--     trạng thái (stage/status, duyệt, kích hoạt) được đổi. Đổi nội dung = phiên bản mới.
-- =============================================================================
BEGIN;

ALTER TABLE model_versions
  ADD COLUMN manifest_sha256 char(64) CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN manifest jsonb,
  ADD CONSTRAINT model_versions_manifest_pair CHECK ((manifest IS NULL) = (manifest_sha256 IS NULL)),
  -- Manifest phải là của chính phiên bản này: cùng tên, cùng file mô hình, cùng dữ liệu train.
  ADD CONSTRAINT model_versions_manifest_matches CHECK (
    manifest IS NULL OR (
      manifest ->> 'model_version' = version
      AND manifest -> 'files' ->> 'binary_model.joblib' = artifact_sha256
      AND manifest -> 'provenance' ->> 'training_data_sha256' = training_data_sha256));

CREATE TABLE decision_versions (
  version         text PRIMARY KEY CHECK (version ~ '^maintai-hybrid-[0-9a-f]{8}$'),
  policy_version  text NOT NULL,
  -- [DENORM] decision -> policy -> model là phụ thuộc hàm; giữ model_version để predictions khoá được bộ ba.
  model_version   text NOT NULL,
  core_inspect    boolean NOT NULL,          -- luật lõi HDF|PWF|OSF nâng NORMAL/WATCH lên INSPECT
  twf_watch       boolean NOT NULL,          -- cửa sổ mòn dao nâng NORMAL lên WATCH ...
  twf_min_risk    double precision NOT NULL CHECK (twf_min_risk BETWEEN 0 AND 1),   -- ... khi điểm ML >= cổng
  rules_version   text NOT NULL CHECK (rules_version ~ '^maintai-rules-[0-9a-f]{8}$'),
  rules_params    jsonb NOT NULL,
  derivation      jsonb NOT NULL DEFAULT '{}',   -- cách chọn cổng trên validation (hybrid.json derived_from)
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'active', 'retired')),
  created_by      bigint NOT NULL REFERENCES users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  approved_by     bigint REFERENCES users,
  approved_at     timestamptz,
  activated_at    timestamptz,
  FOREIGN KEY (policy_version, model_version) REFERENCES policy_versions (version, model_version),
  UNIQUE (version, policy_version, model_version),             -- đích của FK tổ hợp từ predictions
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (status = 'draft' OR approved_by IS NOT NULL),         -- đổi luật quyết định cần duyệt
  CHECK (approved_by IS NULL OR approved_by <> created_by),    -- bốn mắt: không tự duyệt
  CHECK (status NOT IN ('active', 'retired') OR activated_at IS NOT NULL)
);
CREATE UNIQUE INDEX decision_versions_one_active ON decision_versions (status) WHERE status = 'active';

ALTER TABLE predictions
  ADD COLUMN decision_version text,
  ADD COLUMN alert_source text CHECK (alert_source IN ('ML', 'RULE', 'RULE_TWF')),
  -- MATCH SIMPLE: chỉ kiểm khi decision_version có giá trị; khi đó quyết định phải thuộc đúng policy và model
  -- của chính dự đoán này.
  ADD CONSTRAINT predictions_decision_fk FOREIGN KEY (decision_version, policy_version, model_version)
    REFERENCES decision_versions (version, policy_version, model_version),
  ADD CONSTRAINT predictions_decision_only_ml CHECK (mode = 'ML' OR decision_version IS NULL),
  ADD CONSTRAINT predictions_rule_twf_is_watch
    CHECK (alert_source IS DISTINCT FROM 'RULE_TWF' OR (decision_version IS NOT NULL AND alert_level = 'WATCH'));

-- Cột "đóng băng" truyền qua TG_ARGV; tiền tố '?' nghĩa là chỉ đóng băng khi đã có giá trị (bổ sung một lần).
CREATE FUNCTION fn_registry_identity_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  col text;
  once boolean;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    once := left(col, 1) = '?';
    IF once THEN
      col := substr(col, 2);
    END IF;
    IF (to_jsonb(OLD) -> col) IS DISTINCT FROM (to_jsonb(NEW) -> col)
       AND NOT (once AND jsonb_typeof(to_jsonb(OLD) -> col) = 'null') THEN
      RAISE EXCEPTION 'Không sửa được %.% của phiên bản % đã đăng ký: tạo phiên bản mới', TG_TABLE_NAME, col, OLD.version
        USING ERRCODE = 'MA405';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER model_versions_identity_immutable BEFORE UPDATE ON model_versions
  FOR EACH ROW EXECUTE FUNCTION fn_registry_identity_immutable(
    'version', 'artifact_uri', 'artifact_sha256', 'training_data_sha256', 'model_card', '?manifest_sha256', '?manifest');
CREATE TRIGGER policy_versions_identity_immutable BEFORE UPDATE ON policy_versions
  FOR EACH ROW EXECUTE FUNCTION fn_registry_identity_immutable(
    'version', 'model_version', 'threshold_watch', 'threshold_alert', 'derivation', 'created_by', 'created_at');
CREATE TRIGGER decision_versions_identity_immutable BEFORE UPDATE ON decision_versions
  FOR EACH ROW EXECUTE FUNCTION fn_registry_identity_immutable(
    'version', 'policy_version', 'model_version', 'core_inspect', 'twf_watch', 'twf_min_risk',
    'rules_version', 'rules_params', 'derivation', 'created_by', 'created_at');

-- api đọc quyết định active ở hot path (PolicyService); analyst đọc để đánh giá. Đăng ký và kích hoạt chạy
-- bằng vai trò chủ sở hữu qua register_model.py, như model và policy.
GRANT SELECT ON decision_versions TO maintai_api, maintai_analyst;

COMMIT;
