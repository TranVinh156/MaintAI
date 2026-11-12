"""Lệnh python -m src.drift_check (A5): mã thoát và báo cáo dùng được cho quy tắc train lại."""
import json

import pytest

from src import drift_check

TEMPS = ["Air temperature [K]", "Process temperature [K]"]


def _csv(tmp_path, df, name="window.csv"):
    path = tmp_path / name
    df.to_csv(path, index=False)
    return path


def test_window_without_drift_exits_ok(tmp_path, splits):
    path = _csv(tmp_path, splits.train.sample(1000, random_state=1))
    out = tmp_path / "report.json"
    assert drift_check.main([str(path), "--out", str(out)]) == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["overall"] == "OK" and report["model_version"].startswith("maintai-ml-")


def test_shifted_temperatures_exit_alert(tmp_path, splits):
    window = splits.train.sample(1000, random_state=2).copy()
    window[TEMPS] += 3.0   # lệch hệ thống 3 K: cảm biến hiệu chỉnh sai hoặc xưởng nóng lên
    assert drift_check.main([str(_csv(tmp_path, window))]) == 2


def test_report_includes_risk_and_action(splits):
    report = drift_check.check(splits.test.sample(500, random_state=3))
    assert "risk_score" in report and report["action"] == drift_check.ACTION[report["overall"]]


def test_missing_columns_rejected(splits):
    with pytest.raises(ValueError, match="thiếu cột"):
        drift_check.check(splits.test.drop(columns=["Torque [Nm]"]))
