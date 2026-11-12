"""Phát hiện drift (H5). Bộ phát hiện phải im lặng khi không có drift và báo khi có drift thật
hoặc drift giả lập (Ch. 16); ngưỡng xem đầu src/drift.py."""
import numpy as np
import pytest

from src import drift
from src.faults import SILENT_FAULTS, base_records, corrupt

TEMPS = ["Air temperature [K]", "Process temperature [K]"]


class TestPsi:
    def test_identical_distribution_is_zero(self):
        x = np.random.default_rng(0).normal(size=5000)
        assert drift.psi(x, x) == pytest.approx(0.0, abs=1e-9)

    def test_shift_increases_psi(self):
        x = np.random.default_rng(0).normal(size=5000)
        assert drift.psi(x, x + 0.1) < drift.psi(x, x + 0.5) < drift.psi(x, x + 1.0)

    def test_levels(self):
        assert drift.level(0.05) == "OK"
        assert drift.level(0.15) == "WARN"
        assert drift.level(0.25) == "ALERT"


class TestDriftReport:
    def test_no_drift_on_random_windows(self, splits, risk):
        """Cửa sổ lấy ngẫu nhiên từ chính tập train không được báo drift (kiểm tra báo động giả)."""
        ref = splits.train
        for seed in range(10):
            window = ref.sample(1000, random_state=seed)
            report = drift.drift_report(ref, window, risk(ref), risk(window))
            assert report["overall"] == "OK", (seed, report)

    def test_test_split_has_no_drift(self, splits, risk):
        report = drift.drift_report(splits.train, splits.test, risk(splits.train), risk(splits.test))
        assert report["overall"] == "OK"

    def test_natural_time_drift_in_ai4i(self, raw):
        """AI4I có drift thật theo thời gian: nhiệt độ nửa sau khác nửa đầu theo thứ tự UDI."""
        report = drift.drift_report(raw.iloc[:5000], raw.iloc[5000:])
        assert all(report["features"][c]["level"] == "ALERT" for c in TEMPS)
        assert report["features"]["Rotational speed [rpm]"]["level"] == "OK"

    def test_sensor_offset_is_detected(self, splits):
        shifted = splits.test.copy()
        shifted["Air temperature [K]"] += 2
        report = drift.drift_report(splits.train, shifted)
        assert report["features"]["Air temperature [K]"]["level"] == "ALERT"

    def test_silent_unit_change_is_detected(self, splits):
        """Lỗi đổi đơn vị mà schema không bắt được (test_faults.py) thì drift phải bắt được."""
        for name, fault in SILENT_FAULTS.items():
            col = name.split(":", 1)[1]
            window = splits.test.copy()
            window[col] = [fault(r)[col] for r in window.to_dict("records")]
            report = drift.drift_report(splits.train, window)
            assert report["features"][col]["level"] == "ALERT", name
            assert report["unreliable_level"] == "OK", name

    def test_schema_drift_raises_unreliable_rate(self, splits):
        window = splits.test.copy()
        window["Air temperature [K]"] = window["Air temperature [K]"] - 273.15   # gửi theo độ C
        report = drift.drift_report(splits.train, window)
        assert report["unreliable_rate"] == pytest.approx(1.0)
        assert report["overall"] == "ALERT"

    def test_report_includes_risk_score(self, splits, risk):
        report = drift.drift_report(splits.train, splits.test, risk(splits.train), risk(splits.test))
        assert set(report["risk_score"]) == {"psi", "level"}

    def test_corrupt_generator_is_reusable_for_windows(self, splits):
        rows = base_records(splits.test, n=5)
        assert len(list(corrupt(rows, SILENT_FAULTS))) == len(SILENT_FAULTS) * 5
