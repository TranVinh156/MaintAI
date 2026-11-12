"""Bộ dữ liệu lỗi (H3a). CHỦ ĐỀ 3 mục 4: "100% trường hợp dữ liệu sai nghiêm trọng trong bộ
kiểm thử phải bị phát hiện và không được trả về trạng thái Normal như một kết quả hợp lệ"."""
import pytest
from fastapi.testclient import TestClient

import serve
from src.data import validate_record
from src.faults import SEVERE_FAULTS, SILENT_FAULTS, base_records, corrupt
from src.predict import predict


@pytest.fixture(scope="module")
def records(splits):
    return base_records(splits.test, n=50)


def test_base_records_are_valid(records):
    assert all(validate_record(r) == [] for r in records)


def test_every_severe_fault_is_detected(records):
    missed = [(name, bad) for name, _, bad in corrupt(records) if not validate_record(bad)]
    total = len(SEVERE_FAULTS) * len(records)
    assert not missed, f"phát hiện {total - len(missed)}/{total}; bỏ sót, ví dụ: {missed[:3]}"


def test_severe_faults_never_produce_a_prediction(records):
    for name, _, bad in corrupt(records[:5]):
        out = predict(bad)
        assert out["status"] == "UNRELIABLE", name
        assert out["prediction"] is None and out["risk_score"] is None, name


def test_severe_faults_through_http_service(records):
    # Một bản ghi cho mỗi kiểu lỗi qua /predict thật. Lỗi JSON không biểu diễn được (NaN, vô hạn)
    # bị chặn ở tầng HTTP trước khi tới model, nên chỉ gửi các kiểu còn lại.
    with TestClient(serve.app) as client:
        for name, _, bad in corrupt(records[:1]):
            if name.startswith(("nan:", "inf:", "neg_inf:")):
                continue
            out = client.post("/predict", json={"record": bad}).json()
            assert out["status"] == "UNRELIABLE" and out["risk_score"] is None, name


def test_silent_faults_pass_schema_by_design(records):
    """Đổi đơn vị mà giá trị vẫn trong khoảng thì schema không bắt được (Ch. 16).

    Test này ghi lại giới hạn đó; phát hiện bằng drift trên nhiều bản ghi, xem test_drift.py.
    """
    for name, _, bad in corrupt(records, SILENT_FAULTS):
        assert validate_record(bad) == [], name


@pytest.mark.xfail(strict=True, reason="Chờ nhóm quyết định thêm ràng buộc chéo vào data contract "
                                       "(phải sửa cả ml/src/data.py và backend DataContract.java)")
def test_cross_field_constraint_process_hotter_than_air(records):
    r = records[0]
    swapped = {**r, "Air temperature [K]": 305.0, "Process temperature [K]": 304.0}
    assert validate_record(swapped), "nhiệt độ quá trình thấp hơn nhiệt độ môi trường phải bị chặn"
