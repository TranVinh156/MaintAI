"""Kiểm thử thành phần ML MaintAI.

Chạy: pytest tests/ -v  (từ thư mục maintai_ml/)
"""
import json

import pandas as pd
import pytest

from src import config, rules
from src.data import engineer_features, load_raw, load_split, validate_record
from src.policy import apply_policy, load_policy, policy_version_from
from src.predict import predict, predict_and_decide
from src.predict import active_models_dir
from src.train import run as train_run


VALID_RECORD = {
    "Type": "L",
    "Air temperature [K]": 298.1,
    "Process temperature [K]": 308.6,
    "Rotational speed [rpm]": 1551,
    "Torque [Nm]": 42.8,
    "Tool wear [min]": 0,
}


class TestLeakage:
    def test_features_exclude_forbidden_columns(self):
        raw = load_raw()
        feats = engineer_features(raw)
        for col in config.FORBIDDEN_FEATURES:
            assert col not in feats.columns, f"Cột cấm '{col}' xuất hiện trong features"
        # 6 đặc trưng gốc cho phép phải được dùng
        assert len(feats.columns) >= 6

    def test_feature_names_stable(self):
        raw = load_raw()
        feats = engineer_features(raw)
        assert list(feats.columns) == [
            "Type_L", "Type_M", "Type_H",
            "Air temperature [K]", "Process temperature [K]",
            "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]",
            "Power [W]", "TempDiff [K]", "Strain [minNm]", "StrainRatio",
        ]

    def test_splits_disjoint_and_stratified(self):
        splits, stats = load_split()
        # không giao nhau giữa train/val/test (kiểm tra qua UDI)
        sets = [set(s["UDI"]) for s in (splits.train, splits.val, splits.test)]
        assert not (sets[0] & sets[1]) and not (sets[0] & sets[2]) and not (sets[1] & sets[2])
        assert len(splits.train) == 6000 and len(splits.val) == 2000 and len(splits.test) == 2000
        assert stats["failures_test"] == 68


class TestRuleBaseline:
    def test_hdf_rule(self):
        df = pd.DataFrame([{
            "Type": "L",
            "Air temperature [K]": 299.0,
            "Process temperature [K]": 306.0,   # DeltaT = 7.0 < 8.6
            "Rotational speed [rpm]": 1300,      # < 1380
            "Torque [Nm]": 50.0,
            "Tool wear [min]": 0,
        }])
        r = rules.rule_alert(df)
        assert r["hdf"].iloc[0] == 1 and r["alert"].iloc[0] == 1

    def test_pwf_rule_low_power(self):
        df = pd.DataFrame([{
            "Type": "L",
            "Air temperature [K]": 298.1,
            "Process temperature [K]": 308.6,
            "Rotational speed [rpm]": 1100,
            "Torque [Nm]": 15.0,                 # power ~ 1728 W < 3500
            "Tool wear [min]": 0,
        }])
        r = rules.rule_alert(df)
        assert r["pwf"].iloc[0] == 1 and r["alert"].iloc[0] == 1

    def test_osf_rule_by_type(self):
        base = {
            "Air temperature [K]": 298.1,
            "Process temperature [K]": 308.6,
            "Rotational speed [rpm]": 1500,
            "Torque [Nm]": 55.0,
            "Tool wear [min]": 220,              # strain = 12.100
        }
        # L: giới hạn 11.000 -> vượt ; H: giới hạn 13.000 -> không vượt
        df = pd.DataFrame([{**base, "Type": "L"}, {**base, "Type": "H"}])
        r = rules.rule_alert(df)
        assert r["osf"].iloc[0] == 1 and r["osf"].iloc[1] == 0

    def test_normal_row_no_alert(self):
        df = pd.DataFrame([VALID_RECORD])
        r = rules.rule_alert(df)
        assert r["alert"].iloc[0] == 0


class TestPredictAPI:
    def test_output_contract(self):
        out = predict(VALID_RECORD)
        assert out["status"] == "OK"
        assert out["prediction"] in (0, 1)
        assert 0.0 <= out["risk_score"] <= 1.0
        assert out["model_version"].startswith("maintai-ml-")
        assert set(out["failure_type_scores"]) == set(config.FAILURE_MODES)
        # model layer KHÔNG chứa quyết định cảnh báo — ngưỡng thuộc policy
        assert "alert_level" not in out
        assert "thresholds" not in out

    def test_invalid_data_never_normal(self):
        # thiếu trường
        out = predict({"Type": "L", "Torque [Nm]": 10.0})
        assert out["status"] == "UNRELIABLE" and out["prediction"] is None
        # giá trị ngoài khoảng
        out = predict({**VALID_RECORD, "Torque [Nm]": 500.0})
        assert out["status"] == "UNRELIABLE"
        # null
        out = predict({**VALID_RECORD, "Tool wear [min]": None})
        assert out["status"] == "UNRELIABLE"
        # Type sai
        out = predict({**VALID_RECORD, "Type": "X"})
        assert out["status"] == "UNRELIABLE"
        # sai kiểu dữ liệu: phải trả UNRELIABLE, không được ném lỗi
        for bad in ("298.1", True, [1.0], float("inf")):
            out = predict({**VALID_RECORD, "Air temperature [K]": bad})
            assert out["status"] == "UNRELIABLE" and out["prediction"] is None
        # qua policy: dữ liệu lỗi -> UNRELIABLE, không bao giờ Normal
        decided = predict_and_decide({**VALID_RECORD, "Torque [Nm]": 500.0})
        assert decided["alert_level"] == "UNRELIABLE"

    def test_matches_known_row(self):
        # dòng đầu của CSV: không hỏng
        out = predict(VALID_RECORD)
        assert out["prediction"] == 0


class TestPolicy:
    """Ngưỡng thuộc policy, tách rời model (feedback: đổi ngưỡng không được đổi model)."""

    def test_apply_levels(self):
        policy = load_policy()
        t_alert = policy["thresholds"]["alert"]
        t_watch = policy["thresholds"]["watch"]
        assert apply_policy(t_alert + 0.01, policy)["alert_level"] == "INSPECT"
        assert apply_policy((t_alert + t_watch) / 2, policy)["alert_level"] == "WATCH"
        assert apply_policy(t_watch / 2, policy)["alert_level"] == "NORMAL"
        # ranh giới: đúng bằng ngưỡng -> INSPECT / WATCH
        assert apply_policy(t_alert, policy)["alert_level"] == "INSPECT"
        assert apply_policy(t_watch, policy)["alert_level"] == "WATCH"
        # score lỗi -> UNRELIABLE
        assert apply_policy(None, policy)["alert_level"] == "UNRELIABLE"

    def test_threshold_change_is_policy_change_not_model_change(self):
        policy = load_policy()
        v0 = policy["policy_version"]
        tweaked = {**policy, "thresholds": {**policy["thresholds"], "alert": policy["thresholds"]["alert"] + 0.01}}
        v1 = policy_version_from(tweaked["thresholds"])
        assert v1 != v0, "Đổi ngưỡng phải đổi policy_version"

    def test_model_card_has_no_thresholds(self):
        card = __import__("json").loads((active_models_dir() / "model_card.json").read_text(encoding="utf-8"))
        assert "thresholds" not in card, "Ngưỡng phải nằm duy nhất trong policy.json"
        policy = load_policy()
        assert policy["derived_from"]["model_version"] == card["model_version"]


@pytest.mark.slow
class TestReproducibility:
    def test_same_seed_same_model_version_and_predictions(self, tmp_path):
        card = json.loads((active_models_dir() / "model_card.json").read_text(encoding="utf-8"))
        policy = load_policy()

        out_dir = tmp_path / "models"
        card2 = train_run(output_dir=out_dir)
        policy2 = json.loads((out_dir / "policy.json").read_text(encoding="utf-8"))

        # cùng seed -> cùng phiên bản model (hash dữ liệu + feature + tham số, không có ngưỡng)
        assert card2["model_version"] == card["model_version"]
        assert policy2["policy_version"] == policy["policy_version"]
        assert card2["selected_model"] == card["selected_model"]
        assert policy2["thresholds"]["alert"] == pytest.approx(policy["thresholds"]["alert"])
        assert card2["validation_metrics"]["pr_auc"] == pytest.approx(
            card["validation_metrics"]["pr_auc"]
        )

        # Tái lập theo nghĩa KẾT QUẢ TƯƠNG ĐƯƠNG, không phải từng bit (Ch. 24).
        # Train trên hệ điều hành khác làm xác suất lệch rất nhỏ. Ngưỡng do choose_threshold chọn bằng
        # ĐÚNG điểm số của một ca hỏng trong validation, nên ca đó nằm trên ranh giới: trên CI Linux,
        # điểm của nó lệch ~1e-16 và rơi xuống dưới ngưỡng (1/2000 quyết định đổi, mất 1/68 ca hỏng).
        from src.data import engineer_features
        from src.predict import _load
        splits, _ = load_split()
        X_val = engineer_features(splits.val)
        _, m1, _ = _load(None)
        import joblib
        m2 = joblib.load(out_dir / "binary_model.joblib")
        p1 = m1.predict_proba(X_val)[:, 1]
        p2 = m2.predict_proba(X_val)[:, 1]
        assert p1 == pytest.approx(p2, abs=1e-2)
        t_alert = policy["thresholds"]["alert"]
        d1, d2 = p1 >= t_alert, p2 >= t_alert
        flips = int((d1 != d2).sum())
        assert flips <= 0.005 * len(d1), f"{flips}/{len(d1)} quyết định cảnh báo bị đổi"
        y_val = splits.val[config.TARGET].values == 1
        tp1, tp2 = int((d1 & y_val).sum()), int((d2 & y_val).sum())
        assert abs(tp1 - tp2) <= 1, f"số ca hỏng bắt được lệch {tp1} so với {tp2}"
        assert abs(int(d1.sum()) - int(d2.sum())) <= 2, "số cảnh báo trên validation lệch quá 2"


class TestDataQuality:
    def test_validate_record_flags(self):
        assert validate_record(VALID_RECORD) == []
        errors = validate_record({"Type": "L"})
        assert len(errors) == 5  # thiếu 5 trường số

    def test_all_dataset_rows_pass_validation(self):
        """Mọi bản ghi AI4I là dữ liệu cảm biến hợp lệ: khoảng VALID_RANGES không được
        đánh UNRELIABLE cho bản ghi nào (trước đây 109 dòng Air > 304 K bị chặn)."""
        raw = load_raw()
        cols = ["Type"] + list(config.VALID_RANGES)
        invalid = [r for r in raw[cols].to_dict("records") if validate_record(r)]
        assert invalid == []

    def test_known_noise_rows(self):
        """18 dòng có cờ loại lỗi nhưng Machine failure=0, 9 dòng failure không có loại
        — nhiễu đã biết của dataset, phải tồn tại để báo cáo trung thực."""
        raw = load_raw()
        modes = ["TWF", "HDF", "PWF", "OSF", "RNF"]
        flag_no_failure = int(((raw[modes].sum(axis=1) > 0) & (raw[config.TARGET] == 0)).sum())
        failure_no_flag = int(((raw[modes].sum(axis=1) == 0) & (raw[config.TARGET] == 1)).sum())
        assert flag_no_failure >= 15
        assert failure_no_flag >= 5
