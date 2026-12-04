"""Truy vết giữa ML và Server (Ch. 24, B5): seed database phải khớp đúng artifact đang phục vụ.

Server chỉ chấm bằng ML khi policy active trong database thuộc đúng model_version mà dịch vụ ML trả về;
lệch thì backend báo POLICY_MODEL_MISMATCH và lặng lẽ chạy bằng Rule Engine. Train lại mà quên cập nhật
db/seed/demo_data.sql là lỗi kiểu đó, nên test này so từng trường: phiên bản, mã băm, model card, ngưỡng.

Từ V011 khối đăng ký trong seed được SINH từ gói đã niêm phong (tools/register_model.py --write-seed), nên
test chính là so nguyên khối với đầu ra của công cụ; các test so từng trường bên dưới giữ lại làm kiểm tra độc lập.
Luật vật lý có hai bản cài (ml/src/rules.py và backend RuleEngine.java): backend chỉ áp quyết định hybrid khi
RULES_VERSION của nó trùng phiên bản luật đã đăng ký, nên hằng số hai bên phải khớp. Data contract cũng có hai bản
(ml/src/config.py VALID_RANGES và backend DataContract.java): Server chấm bằng luật khi CONTRACT_VERSION lệch.

Chỉ chạy trong repo MaintAI, nơi có thư mục db/; ở repo maintai-ml test tự bỏ qua.
"""
import hashlib
import importlib.util
import json
import re
from pathlib import Path

import pytest

from src import config, manifest
from src.data import contract_version
from src.predict import active_models_dir
from src.rules import rules_version

ROOT = Path(__file__).resolve().parents[2]
SEED = ROOT / "db" / "seed" / "demo_data.sql"
RULE_ENGINE = ROOT / "backend" / "src" / "main" / "java" / "com" / "maintai" / "ingest" / "RuleEngine.java"
DATA_CONTRACT = RULE_ENGINE.with_name("DataContract.java")
pytestmark = pytest.mark.skipif(not SEED.is_file(), reason="không có db/seed: repo chỉ chứa phần ML")


@pytest.fixture(scope="module")
def seed():
    text = SEED.read_text(encoding="utf-8")
    model = re.search(r"INSERT INTO model_versions .*?VALUES \(\s*'([^']+)',\s*'([^']+)',\s*'([0-9a-f]{64})',\s*'([0-9a-f]{64})',"
                      r"\s*\$json\$(.*?)\$json\$", text, re.S)
    policy = re.search(r"INSERT INTO policy_versions .*?VALUES \(\s*'([^']+)', '([^']+)', ([0-9.]+), ([0-9.]+)", text, re.S)
    assert model and policy, "không đọc được model_versions hoặc policy_versions trong seed"
    return {"version": model[1], "uri": model[2], "artifact_sha": model[3], "data_sha": model[4],
            "card": json.loads(model[5]), "policy_version": policy[1], "policy_model": policy[2],
            "watch": float(policy[3]), "alert": float(policy[4])}


def _sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_seed_registers_served_model(seed, card):
    assert seed["version"] == card["model_version"]
    assert seed["uri"].endswith(f"{card['model_version']}/binary_model.joblib")


def test_seed_hashes_match_artifacts(seed):
    assert seed["artifact_sha"] == _sha(active_models_dir() / "binary_model.joblib"), "mô hình đã đổi mà seed chưa cập nhật"
    assert seed["data_sha"] == _sha(config.DATA_PATH)


def test_seed_model_card_matches(seed, card):
    assert seed["card"] == {k: v for k, v in card.items() if k in seed["card"]}
    missing = sorted(set(card) - set(seed["card"]))
    assert set(missing) <= {"split_source"}, f"model card trong seed thiếu {missing}"


def test_seed_policy_matches(seed, policy, card):
    assert seed["policy_version"] == policy["policy_version"]
    assert seed["policy_model"] == card["model_version"]
    assert seed["watch"] == pytest.approx(policy["thresholds"]["watch"], abs=1e-12)
    assert seed["alert"] == pytest.approx(policy["thresholds"]["alert"], abs=1e-12)


def _register_tool():
    spec = importlib.util.spec_from_file_location("register_model", config.PROJECT_DIR / "tools" / "register_model.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_seed_block_is_generated_from_sealed_package():
    rm = _register_tool()
    block = rm.seed_block_in(SEED.read_text(encoding="utf-8"))
    assert block is not None, "seed thiếu khối register_model.py --seed"
    assert block == rm.build_seed_sql(active_models_dir()), (
        "seed lệch gói đang dùng: chạy python ml/tools/register_model.py ml/models/<phiên bản> "
        "--write-seed db/seed/demo_data.sql")


def test_seed_registers_manifest_of_served_package():
    assert manifest.manifest_sha256(active_models_dir()) in SEED.read_text(encoding="utf-8")


@pytest.mark.skipif(not RULE_ENGINE.is_file(), reason="không có backend")
def test_backend_rules_match_ml_rules():
    java = RULE_ENGINE.read_text(encoding="utf-8")
    const = dict(re.findall(r"static final double (\w+) = ([0-9.]+);", java))
    osf = dict((k, float(v)) for k, v in re.findall(r'"([LMH])", ([0-9.]+)', java))
    r = config.RULES
    assert float(const["HDF_DELTA_T_K"]) == r["HDF_delta_T_K"] and float(const["HDF_SPEED_RPM"]) == r["HDF_speed_rpm"]
    assert (float(const["PWF_POWER_LO_W"]), float(const["PWF_POWER_HI_W"])) == tuple(map(float, r["PWF_power_W"]))
    assert (float(const["TWF_WEAR_LO"]), float(const["TWF_WEAR_HI"])) == tuple(map(float, r["TWF_wear_min"]))
    assert osf == {k: float(v) for k, v in r["OSF_minNm"].items()}
    version = re.search(r'RULES_VERSION = "(maintai-rules-[0-9a-f]{8})"', java)
    assert version and version[1] == rules_version(), "đổi tham số luật thì đổi cả RuleEngine.RULES_VERSION"


def test_backend_contract_matches_ml_contract():
    """Miền huấn luyện ở Server (DataContract.FIELDS domLo..domHi) phải đúng VALID_RANGES của ML, cùng CONTRACT_VERSION."""
    java = DATA_CONTRACT.read_text(encoding="utf-8")
    fields = re.findall(r'new Field\("\w+", "\w+", (?:true|false), [0-9.]+, [0-9.]+, ([0-9.]+), ([0-9.]+), "([^"]+)"\)', java)
    assert {name: (float(lo), float(hi)) for lo, hi, name in fields} == {
        k: tuple(map(float, v)) for k, v in config.VALID_RANGES.items()}
    version = re.search(r'CONTRACT_VERSION = "(maintai-contract-[0-9a-f]{8})"', java)
    assert version and version[1] == contract_version(), "đổi data contract thì đổi cả DataContract.CONTRACT_VERSION"
