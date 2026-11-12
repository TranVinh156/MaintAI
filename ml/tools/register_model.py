"""Sinh SQL đăng ký một phiên bản mô hình và policy vào database của Server, rồi chuyển sang dùng nó.

Server chỉ chấm bằng ML khi policy đang active thuộc đúng model_version mà dịch vụ ML trả về; lệch thì
backend báo POLICY_MODEL_MISMATCH và chuyển sang Rule Engine (HotPathService). Vì vậy mỗi lần triển khai
hoặc rollback phải đổi CẢ HAI phía: MODEL_VERSION của container ml và cặp model/policy trong database.

Câu SQL chạy trong một transaction:
1. Đăng ký model_versions và policy_versions nếu chưa có; phiên bản đã có từ trước thì giữ nguyên.
2. Chuyển model đang production sang archived, policy đang active sang retired.
3. Đưa phiên bản này lên production và policy của nó lên active, ghi model_stage_events kèm lý do.

Ràng buộc "bốn mắt" của schema vẫn áp dụng: người duyệt policy phải khác người tạo.

Chạy:
  python tools/register_model.py models/maintai-ml-xxxxxxxx --by ml.binh --approved-by admin --reason "rollback sau sự cố"
  ... | docker compose exec -T db psql -U postgres -d maintai -v ON_ERROR_STOP=1
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ML_DIR))

from src import config  # noqa: E402


def _q(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_sql(version_dir: Path, by: str, approved_by: str, reason: str) -> str:
    card = json.loads((version_dir / "model_card.json").read_text(encoding="utf-8"))
    policy = json.loads((version_dir / "policy.json").read_text(encoding="utf-8"))
    mv, pv = card["model_version"], policy["policy_version"]
    if policy["derived_from"]["model_version"] != mv:
        raise SystemExit(f"policy {pv} thuộc {policy['derived_from']['model_version']}, không thuộc {mv}")
    if by == approved_by:
        raise SystemExit("người duyệt policy phải khác người tạo (ràng buộc bốn mắt của schema)")
    t = policy["thresholds"]
    user = "(SELECT id FROM users WHERE username = {})".format
    return f"""BEGIN;
INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card, stage, registered_by)
VALUES ({_q(mv)}, {_q(f"artifacts/models/{mv}/binary_model.joblib")}, {_q(_sha256(version_dir / "binary_model.joblib"))},
        {_q(_sha256(config.DATA_PATH))}, {_q(json.dumps(card, ensure_ascii=False))}::jsonb, 'staging', {user(_q(by))})
ON CONFLICT (version) DO NOTHING;
INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, derivation, status,
                             created_by, approved_by, approved_at)
VALUES ({_q(pv)}, {_q(mv)}, {t["watch"]!r}, {t["alert"]!r},
        {_q(json.dumps(policy["derived_from"]["validation_metrics"]))}::jsonb, 'approved',
        {user(_q(by))}, {user(_q(approved_by))}, now())
ON CONFLICT (version) DO NOTHING;
INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason)
SELECT version, stage, 'archived', {user(_q(by))}, {_q(reason)} FROM model_versions
 WHERE stage = 'production' AND version <> {_q(mv)};
UPDATE model_versions SET stage = 'archived' WHERE stage = 'production' AND version <> {_q(mv)};
UPDATE policy_versions SET status = 'retired' WHERE status = 'active' AND version <> {_q(pv)};
INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason)
SELECT version, stage, 'production', {user(_q(by))}, {_q(reason)} FROM model_versions
 WHERE version = {_q(mv)} AND stage <> 'production';
UPDATE model_versions SET stage = 'production' WHERE version = {_q(mv)};
UPDATE policy_versions SET status = 'active', activated_at = now() WHERE version = {_q(pv)};
COMMIT;
"""


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("version_dir", type=Path, help="thư mục chứa model_card.json và policy.json của phiên bản")
    ap.add_argument("--by", required=True, help="username kỹ sư ML thực hiện")
    ap.add_argument("--approved-by", required=True, help="username người duyệt policy, khác --by")
    ap.add_argument("--reason", required=True, help="lý do, ghi vào model_stage_events")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    print(build_sql(args.version_dir, args.by, args.approved_by, args.reason))


if __name__ == "__main__":
    main()
