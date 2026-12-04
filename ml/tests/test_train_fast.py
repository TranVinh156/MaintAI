"""Test train nhanh trên dữ liệu nhỏ (Ch. 17: kiểm code pipeline mà không phải train lại toàn bộ).

Chạy đủ code train.run trên khoảng 1.000 dòng: mọi ca hỏng cộng một mẫu ca bình thường, để mỗi loại hỏng
vẫn có ca dương. Test này kiểm code chạy đúng và artifact đủ, KHÔNG kiểm chất lượng mô hình; chất lượng
do test_model_quality.py và test tái lập train lại toàn bộ trong test_ml.py đảm nhiệm.
"""
import hashlib
import json
import time

import pandas as pd
import pytest

from src import config, registry
from src.data import load_raw
from src.predict import predict
from src.train import run as train_run

SMALL_NORMALS = 700
MAX_SECONDS = 15   # máy dev khoảng 3 giây; rộng tay cho runner CI


@pytest.fixture(scope="module")
def small_run(tmp_path_factory):
    raw = load_raw()
    normals = raw[raw[config.TARGET] == 0].sample(SMALL_NORMALS, random_state=0)
    small = pd.concat([raw[raw[config.TARGET] == 1], normals]).sort_values("UDI")
    tmp = tmp_path_factory.mktemp("small")
    path = tmp / "small.csv"
    small.to_csv(path, index=False)

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(config, "DATA_PATH", path)
        t0 = time.perf_counter()
        card = train_run(output_dir=tmp / "models")
        seconds = time.perf_counter() - t0
    return card, tmp / "models", seconds, len(small)


class TestTrainOnSmallData:
    def test_runs_quickly(self, small_run):
        assert small_run[2] < MAX_SECONDS, f"train trên dữ liệu nhỏ mất {small_run[2]:.1f} giây"

    def test_writes_complete_loadable_artifacts(self, small_run):
        card, out, _s, _n = small_run
        assert registry.resolve(out, card["model_version"])[0] == out
        hy = json.loads((out / "hybrid.json").read_text(encoding="utf-8"))
        assert hy["derived_from"]["model_version"] == card["model_version"]
        rec = {"Type": "L", "Air temperature [K]": 298.1, "Process temperature [K]": 308.6,
               "Rotational speed [rpm]": 1551, "Torque [Nm]": 42.8, "Tool wear [min]": 0}
        res = predict(rec, models_dir=out)
        assert res["status"] == "OK" and res["model_version"] == card["model_version"]

    def test_card_describes_the_data_used(self, small_run, card):
        small_card, _out, _s, n = small_run
        assert small_card["validation_stats"]["n_total"] == n
        assert small_card["model_version"] != card["model_version"], "dữ liệu khác phải ra phiên bản khác"
        small_csv = next(small_run[1].parent.glob("small.csv"))
        assert small_card["training_data_sha256"] == hashlib.sha256(small_csv.read_bytes()).hexdigest(), \
            "card ghi mã băm của đúng file đã train"
        assert small_card["selected_model"] in small_card["candidate_val_pr_auc"]

    def test_policy_is_valid_and_points_to_model(self, small_run):
        card, out, _s, _n = small_run
        policy = json.loads((out / "policy.json").read_text(encoding="utf-8"))
        t = policy["thresholds"]
        assert 0 < t["watch"] < t["alert"] < 1
        assert policy["derived_from"]["model_version"] == card["model_version"]
        assert "thresholds" not in card


class TestProvenanceInCard:
    """B2: model card ghi code và môi trường đã tạo ra mô hình (Ch. 24)."""

    def test_records_git_commit(self, small_run):
        code = small_run[0]["code"]
        if code["commit"] is None:
            pytest.skip("không chạy trong repo Git")
        assert len(code["commit"]) == 40 and isinstance(code["dirty"], bool)

    def test_records_full_library_versions(self, small_run):
        card = small_run[0]
        libs = card["libraries"]
        assert libs["scikit-learn"] == card["sklearn_version"]
        assert {"numpy", "pandas", "joblib", "scipy"} <= set(libs)
        assert card["python_version"].count(".") == 2

    def test_seed_is_part_of_model_version(self):
        from src.train import _version_hash
        args = (config.DATA_PATH, ["f"], "gradient_boosting", {"n_estimators": 300})
        assert _version_hash(*args, seed=42) == _version_hash(*args)
        assert _version_hash(*args, seed=7) != _version_hash(*args, seed=42)
