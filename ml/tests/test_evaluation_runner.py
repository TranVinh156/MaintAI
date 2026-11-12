"""Evaluation runner (H1) và bộ ca khó (H3b).

Kiểm tra báo cáo evaluation.json có đủ và nhất quán, protocol chia đọc từ file đúng,
khoảng tin cậy hợp lý, và định nghĩa các nhóm ca khó đúng ở ranh giới.
"""
import hashlib

import numpy as np
import pandas as pd
import pytest

from src import config, hard_cases
from src.data import make_splits, splits_from_file, split_source
from src.evaluate import _check_protocol, bootstrap_ci, markdown_summary
from src.evaluate import run as evaluate_run

METHODS = {"logistic_regression", "random_forest", "gradient_boosting", "rule_full", "rule_core"}


class TestReportContent:
    def test_all_methods_on_same_test_set(self, evaluation):
        baselines = evaluation["test"]["baselines"]
        assert set(baselines) == METHODS
        sizes = {(m["n_records"], m["n_failures"]) for m in baselines.values()}
        assert len(sizes) == 1, "mọi phương pháp phải được đánh giá trên cùng test set"

    def test_selected_model_matches_main_result(self, evaluation):
        selected = evaluation["test"]["baselines"][evaluation["selected_model"]]
        assert selected["confusion"] == evaluation["test"]["ml"]["confusion"]
        assert not selected["refit"]

    def test_required_metrics_present(self, evaluation):
        # CHỦ ĐỀ 3 mục 4: Recall, Precision, F1, PR-AUC, confusion matrix, FNR, cảnh báo sai, tỉ lệ cần người xem
        ml = evaluation["test"]["ml"]
        for key in ("recall", "precision", "f1", "pr_auc", "confusion", "fnr",
                    "false_alarm_per_1000", "false_alarm_per_1000_normal", "human_review_rate"):
            assert key in ml, key
        assert evaluation["test"]["threshold_sweep"], "thiếu bảng ảnh hưởng của ngưỡng trên test"

    def test_false_alarm_definitions_are_consistent(self, evaluation):
        for name, m in evaluation["test"]["baselines"].items():
            c = m["confusion"]
            assert m["false_alarm_per_1000"] == pytest.approx(c["fp"] / m["n_records"] * 1000), name
            assert m["false_alarm_per_1000_normal"] == pytest.approx(c["fp"] / (c["fp"] + c["tn"]) * 1000), name

    def test_confidence_intervals_contain_point_estimate(self, evaluation):
        for name, m in evaluation["test"]["baselines"].items():
            for metric in ("recall", "precision"):
                lo, hi = m["ci"][metric]
                assert 0.0 <= lo <= m[metric] <= hi <= 1.0, f"{name} {metric}"

    def test_provenance_matches_files(self, evaluation, card):
        prov = evaluation["provenance"]
        assert prov["data_sha256"] == hashlib.sha256(config.DATA_PATH.read_bytes()).hexdigest()
        assert prov["sklearn"] == card["sklearn_version"]
        _check_protocol(card, prov["split_source"])

    def test_hard_cases_reported(self, evaluation):
        report = evaluation["test"]["hard_cases_ml"]
        assert set(report) == {"twf_window", "near_hdf", "near_pwf", "near_osf", "near_threshold"}
        for name, h in report.items():
            assert h["failures"] <= h["n"], name

    def test_markdown_lists_every_method(self, evaluation):
        md = markdown_summary(evaluation)
        for name in ("Gradient Boosting", "Random Forest", "Logistic Regression", "Luật đầy đủ", "Luật lõi"):
            assert name in md


class TestRunnerEndToEnd:
    def test_runner_reproduces_committed_report(self, evaluation, tmp_path):
        """Chạy lại runner vào thư mục tạm: kết quả của mô hình chính và hai luật phải khớp báo cáo đã commit.

        Ứng viên fit lại (LogReg, Random Forest) chỉ kiểm cấu trúc: kết quả của chúng có thể lệch rất nhỏ
        giữa hệ điều hành (Ch. 24, tái lập theo nghĩa tương đương).
        """
        result = evaluate_run(reports_dir=tmp_path, n_boot=200)
        for key in ("ml", "rule_baseline_full", "rule_baseline_core"):
            assert result["test"][key]["confusion"] == evaluation["test"][key]["confusion"], key
            # chỉ số dẫn xuất phải tính lại từ chính kết quả vừa chạy, không chỉ đọc file đã commit
            for metric in ("recall", "precision", "false_alarm_per_1000", "false_alarm_per_1000_normal"):
                assert result["test"][key][metric] == pytest.approx(evaluation["test"][key][metric]), (key, metric)
        assert set(result["test"]["baselines"]) == METHODS
        for name, h in evaluation["test"]["hard_cases_ml"].items():
            new = result["test"]["hard_cases_ml"][name]
            # khoảng tin cậy phụ thuộc số lần bootstrap nên không so; các con số đếm phải trùng
            assert {k: new[k] for k in ("n", "failures", "recall", "false_alarms")} == \
                   {k: h[k] for k in ("n", "failures", "recall", "false_alarms")}, name
        for name in ("evaluation.json", "evaluation.md", "pr_curve.png", "threshold_sweep.png", "confusion_matrix.png"):
            assert (tmp_path / name).exists(), name


class TestSplitProtocol:
    def _write(self, tmp_path, spec):
        path = tmp_path / "split.csv"
        spec.to_csv(path, index=False)
        return path

    def _spec_from(self, splits):
        return pd.concat([pd.DataFrame({"UDI": getattr(splits, n)["UDI"], "split": n}) for n in ("train", "val", "test")])

    def test_file_reproduces_same_split(self, raw, tmp_path):
        expected = make_splits(raw)
        loaded = splits_from_file(raw, self._write(tmp_path, self._spec_from(expected)))
        for name in ("train", "val", "test"):
            assert set(getattr(loaded, name)["UDI"]) == set(getattr(expected, name)["UDI"])

    @pytest.mark.parametrize("break_spec", [
        lambda s: s.iloc[1:],                                         # thiếu một UDI
        lambda s: pd.concat([s, s.iloc[:1]]),                         # UDI trùng
        lambda s: s.assign(split=s["split"].replace("val", "valid")),  # nhãn lạ
        lambda s: s.assign(extra=1),                                  # cột thừa
    ])
    def test_invalid_split_file_is_rejected(self, raw, tmp_path, break_spec):
        spec = self._spec_from(make_splits(raw))
        with pytest.raises(ValueError):
            splits_from_file(raw, self._write(tmp_path, break_spec(spec)))

    def test_split_source_identifies_file(self, raw, tmp_path):
        path = self._write(tmp_path, self._spec_from(make_splits(raw)))
        assert split_source(split_path=path)["sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()

    def test_evaluating_on_other_protocol_is_refused(self, card):
        with pytest.raises(ValueError):
            _check_protocol(card, {"type": "file", "sha256": "0" * 64})


class TestBootstrap:
    def test_deterministic_and_ordered(self):
        y = np.array([1] * 20 + [0] * 80)
        pred = np.array([1] * 15 + [0] * 5 + [1] * 10 + [0] * 70)
        a, b = bootstrap_ci(y, pred, n_boot=300), bootstrap_ci(y, pred, n_boot=300)
        assert a == b
        assert a["recall"][0] <= 0.75 <= a["recall"][1]
        assert a["precision"][0] <= 0.6 <= a["precision"][1]

    def test_perfect_predictor_has_degenerate_interval(self):
        y = np.array([1] * 10 + [0] * 90)
        ci = bootstrap_ci(y, y.copy(), n_boot=200)
        assert ci["recall"] == [1.0, 1.0] and ci["precision"] == [1.0, 1.0]


class TestHardCaseMasks:
    BASE = {"Type": "M", "Air temperature [K]": 300.0, "Process temperature [K]": 312.0,
            "Rotational speed [rpm]": 1500, "Torque [Nm]": 40.0, "Tool wear [min]": 100}

    def _mask(self, name, **changes):
        df = pd.DataFrame([{**self.BASE, **changes}])
        return bool(hard_cases.masks(df)[name][0])

    def test_twf_window_bounds(self):
        assert self._mask("twf_window", **{"Tool wear [min]": 200})
        assert self._mask("twf_window", **{"Tool wear [min]": 240})
        assert not self._mask("twf_window", **{"Tool wear [min]": 199})

    def test_near_hdf(self):
        # Chênh lệch nhiệt độ 8,8 K (sát 8,6) và tốc độ thấp: sát luật tản nhiệt
        assert self._mask("near_hdf", **{"Process temperature [K]": 308.8, "Rotational speed [rpm]": 1350})
        assert not self._mask("near_hdf")

    def test_near_pwf_and_osf(self):
        rpm = 1500
        torque_at_3500w = 3500 / (rpm * 2 * np.pi / 60)
        assert self._mask("near_pwf", **{"Torque [Nm]": torque_at_3500w * 1.02})
        assert not self._mask("near_pwf")
        assert self._mask("near_osf", **{"Torque [Nm]": 60.0, "Tool wear [min]": 200})   # 12.000 = giới hạn loại M
        assert not self._mask("near_osf")

    def test_near_threshold_needs_scores(self):
        df = pd.DataFrame([self.BASE] * 3)
        assert "near_threshold" not in hard_cases.masks(df)
        m = hard_cases.masks(df, risk=[0.51, 0.56, 0.70], threshold=0.55)["near_threshold"]
        assert m.tolist() == [True, True, False]
