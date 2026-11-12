"""Fixture dùng chung cho test của ML Component.

Model, policy và dữ liệu chỉ nạp một lần cho cả phiên test (scope="session").
Chạy: cd ml && python -m pytest tests
      bỏ test train lại toàn bộ khi sửa nhanh ở máy: python -m pytest tests -m "not slow"   (CI luôn chạy đủ)
"""
import json

import pytest

from src import config
from src.data import engineer_features, load_raw, load_split
from src.predict import _load, active_models_dir


def pytest_configure(config):
    config.addinivalue_line("markers", "slow: train lại toàn bộ mô hình; CI luôn chạy, máy dev có thể bỏ bằng -m 'not slow'")


@pytest.fixture(scope="session")
def raw():
    return load_raw()


@pytest.fixture(scope="session")
def splits():
    s, _ = load_split()
    return s


@pytest.fixture(scope="session")
def card():
    return json.loads((active_models_dir() / "model_card.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def policy():
    return json.loads((active_models_dir() / "policy.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def evaluation():
    return json.loads((config.REPORTS_DIR / "evaluation.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def binary_model():
    _card, binary, _modes = _load(None)
    return binary


@pytest.fixture(scope="session")
def alert_threshold(policy):
    return policy["thresholds"]["alert"]


@pytest.fixture(scope="session")
def risk(binary_model):
    """risk(df) -> mảng risk_score của mô hình chính cho các bản ghi trong df."""
    return lambda df: binary_model.predict_proba(engineer_features(df))[:, 1]
