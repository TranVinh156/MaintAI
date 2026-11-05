"""Chất lượng pipeline (Ch. 17 Pipeline Quality).

Unit test cho code tự viết của pipeline, nơi lỗi thường im lặng: tính đặc trưng, chọn ngưỡng,
và sự nhất quán giữa artifact đã lưu với môi trường đang chạy.
"""
import math
import re

import numpy as np
import pandas as pd
import pytest
import sklearn

from src import config
from src.data import engineer_features
from src.train import choose_threshold, choose_watch_threshold

ROW = {
    "Type": "L",
    "Air temperature [K]": 298.1,
    "Process temperature [K]": 308.6,
    "Rotational speed [rpm]": 1551,
    "Torque [Nm]": 42.8,
    "Tool wear [min]": 0,
}


class TestFeatureEngineering:
    def test_hand_computed_values(self):
        f = engineer_features(pd.DataFrame([{**ROW, "Tool wear [min]": 100}])).iloc[0]
        assert f["Power [W]"] == pytest.approx(42.8 * 1551 * 2 * math.pi / 60)   # ~6951,6 W
        assert f["TempDiff [K]"] == pytest.approx(10.5)
        assert f["Strain [minNm]"] == pytest.approx(4280.0)
        assert f["StrainRatio"] == pytest.approx(4280.0 / 11000)                 # giới hạn quá tải của loại L
        assert (f["Type_L"], f["Type_M"], f["Type_H"]) == (1, 0, 0)

    @pytest.mark.parametrize("machine_type,limit", [("L", 11000), ("M", 12000), ("H", 13000)])
    def test_strain_ratio_uses_type_limit(self, machine_type, limit):
        f = engineer_features(pd.DataFrame([{**ROW, "Type": machine_type, "Tool wear [min]": 200}])).iloc[0]
        assert f["StrainRatio"] == pytest.approx(42.8 * 200 / limit)

    def test_input_is_not_mutated(self):
        df = pd.DataFrame([ROW])
        before = df.copy()
        engineer_features(df)
        pd.testing.assert_frame_equal(df, before)

    def test_feature_order_matches_model_card(self, card):
        # Thứ tự cột phải đúng như lúc train, nếu không mô hình nhận sai đặc trưng mà không báo lỗi.
        assert list(engineer_features(pd.DataFrame([ROW])).columns) == card["features"]

    def test_unknown_type_gives_nan_ratio(self):
        # Type lạ không được lặng lẽ thành số hợp lệ; validate_record chặn trước, đây là lớp thứ hai.
        f = engineer_features(pd.DataFrame([{**ROW, "Type": "X"}])).iloc[0]
        assert np.isnan(f["StrainRatio"])


class TestThresholdSelection:
    # 10 ca dương, 10 ca âm; score sắp sẵn để biết trước kết quả đúng.
    Y = np.array([1] * 10 + [0] * 10)
    P = np.array([0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.3, 0.2,
                  0.7, 0.5, 0.4, 0.35, 0.25, 0.15, 0.1, 0.05, 0.02, 0.01])

    def test_highest_threshold_reaching_recall(self):
        t = choose_threshold(self.Y, self.P, min_recall=0.8)
        # Recall 0,8 cần 8/10 ca dương: ngưỡng cao nhất là 0,6.
        assert t["alert"] == pytest.approx(0.6)
        assert t["val_recall_at_alert"] >= 0.8

    def test_chosen_threshold_actually_reaches_recall(self):
        for target in (0.5, 0.8, 0.9, 1.0):
            t = choose_threshold(self.Y, self.P, min_recall=target)
            recall = ((self.P >= t["alert"]) & (self.Y == 1)).sum() / self.Y.sum()
            assert recall >= target

    def test_watch_threshold_not_above_alert(self):
        alert = choose_threshold(self.Y, self.P, min_recall=0.8)["alert"]
        watch = choose_watch_threshold(self.Y, self.P, watch_recall=0.95)["watch"]
        assert watch <= alert


class TestArtifacts:
    def test_installed_sklearn_matches_training(self, card):
        # joblib chỉ an toàn khi đúng phiên bản scikit-learn đã train.
        assert sklearn.__version__ == card["sklearn_version"]

    @pytest.mark.parametrize("req", ["requirements.txt", "requirements-serve.txt"])
    def test_requirements_pin_training_sklearn(self, card, req):
        text = (config.PROJECT_DIR / req).read_text(encoding="utf-8")
        assert re.search(rf"^scikit-learn=={re.escape(card['sklearn_version'])}\s*$", text, re.M), req

    def test_policy_thresholds_are_ordered(self, policy):
        t = policy["thresholds"]
        assert 0.0 < t["watch"] <= t["alert"] < 1.0
