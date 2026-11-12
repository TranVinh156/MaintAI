"""Chất lượng mô hình (Ch. 15 Model Quality) và cổng phát hành.

- Cổng chất lượng: mục tiêu của CHỦ ĐỀ 3 trên test set, và báo cáo phải khớp mô hình hiện có.
- Baseline: mô hình được chọn phải hơn baseline đơn giản.
- Slice: không nhóm đủ lớn nào được kém xa mục tiêu; nhóm nhỏ chỉ được ghi cảnh báo.
- Behavioral test: Minimum Functionality, Invariance, Directional Expectation.
  Invariant của ML hiếm khi tuyệt đối, nên đo TỈ LỆ VI PHẠM và so với ngưỡng cho phép.

Lưu ý: test chỉ đọc tập test, không dùng để chỉnh mô hình hay ngưỡng. Chỉnh theo test set
làm kết quả báo cáo lạc quan giả (bẫy "overfit test set" của Ch. 15).
"""
import warnings

import numpy as np
import pytest

from src import config
from src.rules import rule_alert

# Sàn recall cho slice đủ lớn. Thấp hơn mục tiêu tổng 0,85 vì slice 20–40 ca dao động mạnh.
SLICE_MIN_N = 20
SLICE_MIN_RECALL = 0.80

# Ngưỡng tỉ lệ vi phạm cho behavioral test, đặt sau khi đo mô hình maintai-ml-b0f0d488:
#   nhiễu nhỏ đảo quyết định 0,25% bản ghi; tăng tool wear 10 phút làm risk giảm hơn 0,05 ở 2,6% bản ghi.
MAX_NOISE_FLIP_RATE = 0.01
MAX_WEAR_DECREASE_RATE = 0.05
SENSOR_NOISE = {
    "Air temperature [K]": 0.05,
    "Process temperature [K]": 0.05,
    "Rotational speed [rpm]": 1,
    "Torque [Nm]": 0.05,
}


class TestQualityGate:
    def test_report_meets_project_targets(self, evaluation):
        ml, target = evaluation["test"]["ml"], evaluation["targets"]
        assert ml["recall"] >= target["recall_failure"], "Recall trên test dưới mục tiêu của đề"
        assert ml["precision"] >= target["precision_failure"], "Precision trên test dưới mục tiêu của đề"

    def test_report_belongs_to_current_model_and_policy(self, evaluation, card, policy):
        assert evaluation["model_version"] == card["model_version"]
        assert evaluation["policy_version"] == policy["policy_version"]
        assert evaluation["alert_threshold"] == pytest.approx(policy["thresholds"]["alert"])

    def test_report_is_reproduced_by_current_model(self, evaluation, splits, risk, alert_threshold):
        """Tính lại confusion matrix trên test từ mô hình đang có.

        Bắt trường hợp báo cáo cũ được giữ lại sau khi mô hình hoặc ngưỡng đã đổi.
        """
        y = splits.test[config.TARGET].values
        pred = risk(splits.test) >= alert_threshold
        actual = {
            "tp": int((pred & (y == 1)).sum()), "fn": int((~pred & (y == 1)).sum()),
            "fp": int((pred & (y == 0)).sum()), "tn": int((~pred & (y == 0)).sum()),
        }
        assert actual == evaluation["test"]["ml"]["confusion"]


class TestBaselines:
    def test_selected_model_is_best_candidate(self, card):
        scores = card["candidate_val_pr_auc"]
        assert card["selected_model"] == max(scores, key=scores.get)

    def test_beats_simple_baseline(self, card):
        # Logistic Regression là baseline đơn giản bắt buộc theo đề.
        scores = card["candidate_val_pr_auc"]
        assert scores[card["selected_model"]] >= scores["logistic_regression"] + 0.2

    def test_only_ml_meets_both_targets(self, evaluation):
        # Luật vật lý là baseline mạnh trên AI4I; ML phải đạt cả hai mục tiêu mà luật không đạt.
        target = evaluation["targets"]
        def meets(m):
            return m["recall"] >= target["recall_failure"] and m["precision"] >= target["precision_failure"]
        assert meets(evaluation["test"]["ml"])
        assert not meets(evaluation["test"]["rule_baseline_full"])
        assert not meets(evaluation["test"]["rule_baseline_core"])


class TestSlices:
    @staticmethod
    def _check(name, mask, pred):
        n = int(mask.sum())
        recall = float(pred[mask].mean()) if n else float("nan")
        if n < SLICE_MIN_N:
            warnings.warn(f"slice {name}: chỉ {n} ca hỏng, recall {recall:.2f} chưa đủ mẫu để làm cổng", stacklevel=2)
            return
        assert recall >= SLICE_MIN_RECALL, f"slice {name}: recall {recall:.3f} với n={n}"

    def test_machine_type_slices(self, splits, risk, alert_threshold):
        test = splits.test
        y = test[config.TARGET].values == 1
        pred = risk(test) >= alert_threshold
        for t in sorted(config.VALID_TYPES):
            self._check(f"Type={t}", (test["Type"].values == t) & y, pred)

    def test_failure_mode_slices(self, splits, risk, alert_threshold):
        test = splits.test
        y = test[config.TARGET].values == 1
        pred = risk(test) >= alert_threshold
        for mode in config.FAILURE_MODES:
            self._check(mode, (test[mode].values == 1) & y, pred)


class TestBehavior:
    def test_minimum_functionality_physical_rules(self, raw, risk, alert_threshold):
        """MFT: mọi bản ghi chạm luật tản nhiệt, công suất hoặc quá tải phải được cảnh báo.

        Đây là năng lực cốt lõi: các luật này chắc chắn gây hỏng trong quá trình sinh AI4I.
        """
        core = raw[rule_alert(raw)["core"] == 1]
        assert len(core) > 200
        missed = core[risk(core) < alert_threshold]
        assert missed.empty, f"bỏ sót {len(missed)} ca chạm luật vật lý, UDI {missed['UDI'].head(10).tolist()}"

    def test_invariance_to_sensor_noise(self, splits, risk, alert_threshold):
        """Invariance: nhiễu nhỏ hơn sai số cảm biến gần như không được đảo quyết định cảnh báo."""
        base = splits.val
        noisy = base.copy()
        rng = np.random.default_rng(0)
        for col, eps in SENSOR_NOISE.items():
            noisy[col] = noisy[col] + rng.uniform(-eps, eps, len(noisy))
        flips = ((risk(base) >= alert_threshold) != (risk(noisy) >= alert_threshold)).mean()
        assert flips <= MAX_NOISE_FLIP_RATE, f"nhiễu nhỏ đảo {flips:.2%} quyết định"

    def test_directional_tool_wear(self, splits, risk):
        """Directional: dao mòn thêm 10 phút, các thông số khác giữ nguyên, thì rủi ro không được giảm rõ."""
        base = splits.val
        worn = base.copy()
        worn["Tool wear [min]"] = np.minimum(worn["Tool wear [min]"] + 10, config.VALID_RANGES["Tool wear [min]"][1])
        rate = (risk(worn) < risk(base) - 0.05).mean()
        assert rate <= MAX_WEAR_DECREASE_RATE, f"risk giảm rõ ở {rate:.2%} bản ghi khi dao mòn thêm"

    def test_identifiers_do_not_matter(self, splits, risk):
        """Invariance: UDI và Product ID không phải đặc trưng, đổi chúng không được đổi risk."""
        base = splits.val.head(200)
        shuffled = base.copy()
        shuffled["UDI"] = shuffled["UDI"].sample(frac=1, random_state=0).values
        shuffled["Product ID"] = "X00000"
        assert np.array_equal(risk(base), risk(shuffled))
