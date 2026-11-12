"""Truy vết giữa ML và Server (Ch. 24, B5): seed database phải khớp đúng artifact đang phục vụ.

Server chỉ chấm bằng ML khi policy active trong database thuộc đúng model_version mà dịch vụ ML trả về;
lệch thì backend báo POLICY_MODEL_MISMATCH và lặng lẽ chạy bằng Rule Engine. Train lại mà quên cập nhật
db/seed/demo_data.sql là lỗi kiểu đó, nên test này so từng trường: phiên bản, mã băm, model card, ngưỡng.

Chỉ chạy trong repo MaintAI, nơi có thư mục db/; ở repo maintai-ml test tự bỏ qua.
"""
import hashlib
import json
import re
from pathlib import Path

import pytest

from src import config
from src.predict import active_models_dir

SEED = Path(__file__).resolve().parents[2] / "db" / "seed" / "demo_data.sql"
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
