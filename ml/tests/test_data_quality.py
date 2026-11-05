"""Chất lượng dữ liệu (Ch. 16 Data Quality) và truy vết nguồn gốc dữ liệu.

Kiểm tra các giả định mà pipeline dựa vào nhưng không tự kiểm: schema, khoảng vật lý,
tỉ lệ hỏng, tính phân tầng của protocol chia, và dữ liệu đúng là bản đã dùng để train.
"""
import pytest

from src import config
from src.data import engineer_features, validate_record
from src.train import _version_hash

SENSOR_COLUMNS = list(config.VALID_RANGES)


class TestSchema:
    def test_required_columns_present(self, raw):
        expected = {"UDI", "Product ID", "Type", *SENSOR_COLUMNS, config.TARGET, "TWF", "HDF", "PWF", "OSF", "RNF"}
        assert expected <= set(raw.columns)

    def test_no_missing_values(self, raw):
        assert not raw[["Type", *SENSOR_COLUMNS, config.TARGET]].isna().any().any()

    def test_sensor_columns_are_numeric(self, raw):
        for col in SENSOR_COLUMNS:
            assert raw[col].dtype.kind in "if", f"{col} không phải kiểu số"

    def test_udi_is_complete_timeline(self, raw):
        # Thứ tự UDI là dòng thời gian của một máy: phải liên tục, không trùng, không thiếu.
        assert raw["UDI"].tolist() == list(range(1, len(raw) + 1))

    def test_type_values(self, raw):
        assert set(raw["Type"]) == config.VALID_TYPES

    def test_labels_are_binary(self, raw):
        for col in (config.TARGET, "TWF", "HDF", "PWF", "OSF", "RNF"):
            assert set(raw[col].unique()) <= {0, 1}


class TestPhysicalPlausibility:
    def test_process_hotter_than_air(self, raw):
        # Nhiệt độ quá trình luôn cao hơn nhiệt độ môi trường; vi phạm là dấu hiệu lỗi đơn vị hoặc đảo cột.
        assert (raw["Process temperature [K]"] > raw["Air temperature [K]"]).all()

    def test_derived_features_are_finite(self, raw):
        feats = engineer_features(raw)
        assert feats.notna().all().all()
        assert (feats["Power [W]"] > 0).all()


class TestDistribution:
    def test_failure_rate_matches_known_value(self, raw):
        # AI4I có 339/10.000 ca hỏng. Lệch khỏi khoảng này nghĩa là file dữ liệu đã bị đổi.
        assert 0.030 <= raw[config.TARGET].mean() <= 0.040

    def test_splits_keep_failure_rate(self, raw, splits):
        overall = raw[config.TARGET].mean()
        for name in ("train", "val", "test"):
            rate = getattr(splits, name)[config.TARGET].mean()
            assert abs(rate - overall) < 0.005, f"tập {name} lệch tỉ lệ hỏng: {rate:.4f} so với {overall:.4f}"


class TestValidationBoundaries:
    BASE = {
        "Type": "M",
        "Air temperature [K]": 300.0,
        "Process temperature [K]": 310.0,
        "Rotational speed [rpm]": 1500,
        "Torque [Nm]": 40.0,
        "Tool wear [min]": 100,
    }

    @pytest.mark.parametrize("col", SENSOR_COLUMNS)
    def test_bounds_are_inclusive(self, col):
        lo, hi = config.VALID_RANGES[col]
        assert validate_record({**self.BASE, col: lo}) == []
        assert validate_record({**self.BASE, col: hi}) == []

    @pytest.mark.parametrize("col", SENSOR_COLUMNS)
    def test_just_outside_bounds_is_rejected(self, col):
        lo, hi = config.VALID_RANGES[col]
        assert validate_record({**self.BASE, col: lo - 0.01})
        assert validate_record({**self.BASE, col: hi + 0.01})


class TestProvenance:
    def test_model_version_matches_dataset_and_params(self, card, binary_model):
        """Tính lại model_version từ file dữ liệu và tham số mô hình đã lưu.

        Khớp nghĩa là mô hình trong models/ được train từ đúng ai4i2020.csv hiện có.
        Nếu ai đó thay file dữ liệu mà không train lại, test này đỏ.
        """
        params = {
            k: (v if isinstance(v, (int, float, str, bool, type(None))) else str(v))
            for k, v in binary_model.get_params(deep=False).items()
        }
        digest = _version_hash(config.DATA_PATH, card["features"], card["selected_model"], params)
        assert f"maintai-ml-{digest}" == card["model_version"]
