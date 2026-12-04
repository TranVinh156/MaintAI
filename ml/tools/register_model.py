"""Sinh SQL đăng ký một phiên bản mô hình, policy và quyết định hybrid vào database của Server.

Server chỉ chấm bằng ML khi policy đang active thuộc đúng model_version mà dịch vụ ML trả về; lệch thì
backend báo POLICY_MODEL_MISMATCH và chuyển sang Rule Engine (HotPathService). Vì vậy mỗi lần triển khai
hoặc rollback phải đổi CẢ HAI phía: MODEL_VERSION của container ml và bộ model/policy/quyết định trong database.

Mọi giá trị lấy từ gói đã niêm phong (MANIFEST.json, src/manifest.py), không tính lại từ file đang có trong repo:
thư mục lệch niêm phong thì từ chối; mã băm dữ liệu là mã băm lúc train, ghi trong manifest. Quyết định hybrid
(hybrid.json) chỉ được đăng ký khi tham số luật hiện tại đúng là tham số lúc chọn cổng TWF (băm lại ra đúng
hybrid_version), vì backend áp quyết định bằng luật của chính nó (RuleEngine.RULES_VERSION).

Hai chế độ:
- mặc định: một transaction đăng ký rồi CHUYỂN sang phiên bản này (archive model cũ, retire policy và quyết định
  cũ, ghi model_stage_events). Dùng khi triển khai và rollback.
- --seed: khối chèn-nếu-chưa-có cho db/seed/demo_data.sql, chạy lại mỗi lần migrate mà không đổi phiên bản đang
  dùng. tests/test_traceability.py kiểm khối trong seed đúng bằng đầu ra của lệnh này.

Cả hai chế độ dừng (RAISE) nếu database đã có phiên bản cùng tên với mã băm khác: phiên bản đã đăng ký không
được thay nội dung. Hàng đăng ký trước khi có manifest (V011) được bổ sung manifest một lần.

Ràng buộc "bốn mắt" của schema vẫn áp dụng: người duyệt policy và quyết định phải khác người tạo.

Chạy:
  python tools/register_model.py models/maintai-ml-xxxxxxxx --by ml.binh --approved-by admin --reason "rollback sau sự cố" \\
    | docker compose exec -T db psql -U postgres -d maintai -v ON_ERROR_STOP=1
  python tools/register_model.py models/maintai-ml-b0f0d488 --seed                                 # in khối seed
  python tools/register_model.py models/maintai-ml-b0f0d488 --write-seed ../db/seed/demo_data.sql  # thay khối trong seed
"""
import argparse
import json
import re
import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ML_DIR))

from src import hybrid, manifest  # noqa: E402
from src.rules import rules_version  # noqa: E402
from src import config  # noqa: E402

SEED_BEGIN = "-- BEGIN register_model.py --seed {version}: sinh tự động, không sửa tay (ml/tests/test_traceability.py)"
SEED_END = "-- END register_model.py --seed"
SEED_DEFAULTS = {"by": "ml.binh", "approved_by": "admin", "reason": "Promote lần đầu sau đánh giá test set"}
TZ = "Asia/Ho_Chi_Minh"   # created_at trong model card và policy là giờ địa phương không kèm múi giờ


def _q(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def _json(obj, tag="json") -> str:
    return f"${tag}${json.dumps(obj, ensure_ascii=False, separators=(',', ':'))}${tag}$::jsonb"


def _user(name: str) -> str:
    return f"(SELECT id FROM users WHERE username = {_q(name)})"


def _at(created_at: str) -> str:
    return f"(timestamp {_q(created_at.replace('T', ' '))} AT TIME ZONE {_q(TZ)})"


def load_bundle(version_dir: Path) -> dict:
    """Đọc gói đã niêm phong và kiểm tính nhất quán giữa model, policy, quyết định và luật hiện tại."""
    version_dir = Path(version_dir)
    found = manifest.problems(version_dir)
    if found:
        raise SystemExit(f"{version_dir.name} không khớp niêm phong, không đăng ký: " + "; ".join(found))
    read = lambda name: json.loads((version_dir / name).read_text(encoding="utf-8"))  # noqa: E731
    card, policy, man = read("model_card.json"), read("policy.json"), manifest.load(version_dir)
    mv, pv = card["model_version"], policy["policy_version"]
    if policy["derived_from"]["model_version"] != mv:
        raise SystemExit(f"policy {pv} thuộc {policy['derived_from']['model_version']}, không thuộc {mv}")
    data_sha = man["provenance"].get("training_data_sha256")
    if not data_sha:
        raise SystemExit(f"manifest của {mv} không ghi training_data_sha256")
    decision = None
    if (version_dir / hybrid.HYBRID_FILE).is_file():
        hy = read(hybrid.HYBRID_FILE)
        src = hy["derived_from"]
        if (src["model_version"], src["policy_version"]) != (mv, pv):
            raise SystemExit(f"{hy['hybrid_version']} chọn trên {src['model_version']}/{src['policy_version']}, "
                             f"không phải {mv}/{pv}")
        if hybrid.hybrid_version_from(hy, pv) != hy["hybrid_version"]:
            raise SystemExit(f"tham số luật trong src/config.py RULES đã đổi từ khi chọn {hy['hybrid_version']}: "
                             "chọn lại cổng TWF trên phiên bản mới thay vì đăng ký quyết định cũ")
        decision = {"version": hy["hybrid_version"], "core_inspect": bool(hy["core_inspect"]),
                    "twf_watch": bool(hy["twf_watch"]), "twf_min_risk": float(hy["twf_min_risk"]),
                    "rules_version": rules_version(), "rules_params": config.RULES,
                    "derivation": hy["derived_from"], "created_at": hy["created_at"]}
    return {"dir": version_dir, "card": card, "policy": policy, "mv": mv, "pv": pv, "decision": decision,
            "artifact_sha": man["files"]["binary_model.joblib"], "data_sha": data_sha,
            "manifest": man, "manifest_sha": manifest.manifest_sha256(version_dir)}


def _insert_model(b: dict, stage: str, by: str, registered_at: str) -> str:
    mv = b["mv"]
    return f"""INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card,
                            manifest_sha256, manifest, stage, registered_by, registered_at)
VALUES (
  {_q(mv)},
  {_q(f"artifacts/models/{mv}/binary_model.joblib")},
  {_q(b["artifact_sha"])},
  {_q(b["data_sha"])},
  {_json(b["card"])},
  {_q(b["manifest_sha"])},
  {_json(b["manifest"], "manifest")},
  {_q(stage)},
  {_user(by)},
  {registered_at}
) ON CONFLICT (version) DO UPDATE SET manifest_sha256 = EXCLUDED.manifest_sha256, manifest = EXCLUDED.manifest
  WHERE model_versions.manifest_sha256 IS NULL;
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM model_versions WHERE version = {_q(mv)}
                 AND artifact_sha256 = {_q(b["artifact_sha"])} AND manifest_sha256 = {_q(b["manifest_sha"])}) THEN
    RAISE EXCEPTION 'model_versions đã có % với mã băm khác gói này: phiên bản đã đăng ký không được thay nội dung', {_q(mv)};
  END IF;
END
$check$;"""


def _insert_policy(b: dict, status: str, by: str, approved_by: str, created: str, approved: str, conflict: str) -> str:
    t = b["policy"]["thresholds"]
    activated = approved if status == "active" else "NULL"
    return f"""INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, derivation, status,
                             created_by, created_at, approved_by, approved_at, activated_at)
VALUES (
  {_q(b["pv"])}, {_q(b["mv"])}, {t["watch"]!r}, {t["alert"]!r},
  {_json(b["policy"]["derived_from"]["validation_metrics"])}, {_q(status)},
  {_user(by)}, {created},
  {_user(approved_by)}, {approved},
  {activated}
) {conflict};"""


def _insert_decision(b: dict, status: str, by: str, approved_by: str, created: str, approved: str, conflict: str) -> str:
    d = b["decision"]
    activated = approved if status == "active" else "NULL"
    flags = f"{str(d['core_inspect']).lower()}, {str(d['twf_watch']).lower()}, {d['twf_min_risk']!r}"
    return f"""INSERT INTO decision_versions (version, policy_version, model_version, core_inspect, twf_watch, twf_min_risk,
                               rules_version, rules_params, derivation, status,
                               created_by, created_at, approved_by, approved_at, activated_at)
VALUES (
  {_q(d["version"])}, {_q(b["pv"])}, {_q(b["mv"])}, {flags},
  {_q(d["rules_version"])}, {_json(d["rules_params"])},
  {_json(d["derivation"])}, {_q(status)},
  {_user(by)}, {created},
  {_user(approved_by)}, {approved},
  {activated}
) {conflict};"""


def build_sql(version_dir: Path, by: str, approved_by: str, reason: str) -> str:
    """Một transaction: đăng ký nếu chưa có, rồi đưa model, policy và quyết định của gói này lên dùng."""
    if by == approved_by:
        raise SystemExit("người duyệt phải khác người tạo (ràng buộc bốn mắt của schema)")
    b = load_bundle(version_dir)
    mv, pv, d = b["mv"], b["pv"], b["decision"]
    now = "now()"
    parts = ["BEGIN;", _insert_model(b, "staging", by, now),
             _insert_policy(b, "approved", by, approved_by, now, now, "ON CONFLICT (version) DO NOTHING")]
    if d:
        parts.append(_insert_decision(b, "approved", by, approved_by, now, now, "ON CONFLICT (version) DO NOTHING"))
    keep_decision = f" AND version <> {_q(d['version'])}" if d else ""
    parts.append(f"""INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason)
SELECT version, stage, 'archived', {_user(by)}, {_q(reason)} FROM model_versions
 WHERE stage = 'production' AND version <> {_q(mv)};
UPDATE model_versions SET stage = 'archived' WHERE stage = 'production' AND version <> {_q(mv)};
UPDATE policy_versions SET status = 'retired' WHERE status = 'active' AND version <> {_q(pv)};
-- Phiên bản không có hybrid.json: không quyết định nào active, backend chỉ dùng policy và luật lõi.
UPDATE decision_versions SET status = 'retired' WHERE status = 'active'{keep_decision};
INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason)
SELECT version, stage, 'production', {_user(by)}, {_q(reason)} FROM model_versions
 WHERE version = {_q(mv)} AND stage <> 'production';
UPDATE model_versions SET stage = 'production' WHERE version = {_q(mv)};
UPDATE policy_versions SET status = 'active', activated_at = now() WHERE version = {_q(pv)};""")
    if d:
        parts.append(f"UPDATE decision_versions SET status = 'active', activated_at = now() WHERE version = {_q(d['version'])};")
    parts.append("COMMIT;")
    return "\n".join(parts) + "\n"


def build_seed_sql(version_dir: Path, by: str = SEED_DEFAULTS["by"], approved_by: str = SEED_DEFAULTS["approved_by"],
                   reason: str = SEED_DEFAULTS["reason"]) -> str:
    """Khối seed: chỉ chèn khi chưa có, không đổi phiên bản đang dùng; thời điểm lấy từ created_at của từng file."""
    if by == approved_by:
        raise SystemExit("người duyệt phải khác người tạo (ràng buộc bốn mắt của schema)")
    b = load_bundle(version_dir)
    mv, d = b["mv"], b["decision"]
    card_at, policy_at = _at(b["card"]["created_at"]), _at(b["policy"]["created_at"])
    parts = [SEED_BEGIN.format(version=mv),
             _insert_model(b, "production", by, card_at),
             f"""INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason, created_at)
SELECT {_q(mv)}, 'staging', 'production', {_user(by)}, {_q(reason)}, {card_at}
WHERE NOT EXISTS (SELECT 1 FROM model_stage_events WHERE model_version = {_q(mv)});""",
             _insert_policy(b, "active", by, approved_by, policy_at, policy_at, "ON CONFLICT DO NOTHING")]
    if d:
        decision_at = _at(d["created_at"])
        parts.append(_insert_decision(b, "active", by, approved_by, decision_at, decision_at, "ON CONFLICT DO NOTHING"))
    parts.append(SEED_END)
    return "\n".join(parts) + "\n"


SEED_BLOCK = re.compile(re.escape(SEED_BEGIN.split(" {version}")[0]) + r".*?" + re.escape(SEED_END) + r"\r?\n", re.S)


def seed_block_in(text: str) -> str | None:
    """Khối seed đang có trong file seed (đổi CRLF thành LF), hoặc None."""
    m = SEED_BLOCK.search(text)
    return m.group(0).replace("\r\n", "\n") if m else None


def write_seed(seed_file: Path, block: str) -> None:
    """Thay khối seed trong file bằng block, giữ kiểu xuống dòng của file."""
    raw = seed_file.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    if not SEED_BLOCK.search(raw):
        raise SystemExit(f"{seed_file} chưa có khối '{SEED_END}': đặt khối lần đầu bằng tay rồi chạy lại")
    new = SEED_BLOCK.sub(lambda _m: block.replace("\n", eol), raw, count=1)
    seed_file.write_bytes(new.encode("utf-8"))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("version_dir", type=Path, help="thư mục phiên bản đã niêm phong (có MANIFEST.json)")
    ap.add_argument("--seed", action="store_true", help="in khối seed cho db/seed/demo_data.sql thay cho SQL chuyển phiên bản")
    ap.add_argument("--write-seed", type=Path, metavar="FILE", help="cùng --seed: thay khối seed trong FILE thay vì in ra")
    ap.add_argument("--by", help="username kỹ sư ML thực hiện")
    ap.add_argument("--approved-by", help="username người duyệt policy và quyết định, khác --by")
    ap.add_argument("--reason", help="lý do, ghi vào model_stage_events")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    if args.seed or args.write_seed:
        opts = {k: v for k, v in (("by", args.by), ("approved_by", args.approved_by), ("reason", args.reason)) if v}
        block = build_seed_sql(args.version_dir, **opts)
        if args.write_seed:
            write_seed(args.write_seed, block)
            print(f"đã thay khối seed trong {args.write_seed}")
        else:
            print(block, end="")
        return
    missing = [n for n, v in (("--by", args.by), ("--approved-by", args.approved_by), ("--reason", args.reason)) if not v]
    if missing:
        ap.error("thiếu " + ", ".join(missing))
    print(build_sql(args.version_dir, args.by, args.approved_by, args.reason), end="")


if __name__ == "__main__":
    main()
