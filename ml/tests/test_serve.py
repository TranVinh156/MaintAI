"""Dịch vụ ML qua HTTP (Ch. 18 System Quality): component test và contract test với Server.

Server (backend/.../MlClient.java) gửi {"record": {...tên cột AI4I...}, "explain": bool} tới /predict
và đọc: status, risk_score, model_version, failure_type_scores, explanations, errors.
Phía backend chỉ test với ML giả (MlClientComponentTest); file này kiểm phía ML thật.
"""
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient

import serve
from src import config
from src.data import contract_version

RECORD = {
    "Type": "L",
    "Air temperature [K]": 298.1,
    "Process temperature [K]": 308.6,
    "Rotational speed [rpm]": 1551,
    "Torque [Nm]": 42.8,
    "Tool wear [min]": 0,
}
# Bản ghi chạm luật tản nhiệt kém: chênh lệch nhiệt độ 7 K < 8,6 K và tốc độ 1.300 rpm < 1.380 rpm.
HDF_RECORD = {**RECORD, "Air temperature [K]": 302.0, "Process temperature [K]": 309.0, "Rotational speed [rpm]": 1300}

# Ngân sách thời gian rộng tay cho runner CI; Server tự cắt ở ML_TIMEOUT_MS = 1500 ms.
MAX_P95_MS = 300


@pytest.fixture(scope="module")
def client():
    with TestClient(serve.app) as c:   # "with" để chạy lifespan: nạp model và baseline giải thích
        yield c


def predict(client, record, explain=False):
    resp = client.post("/predict", json={"record": record, "explain": explain})
    assert resp.status_code == 200, resp.text
    return resp.json()


class TestHealth:
    def test_reports_loaded_model(self, client, card):
        body = client.get("/health").json()
        assert body["status"] == "ok"
        assert body["model_version"] == card["model_version"]
        assert body["sklearn_version"] == card["sklearn_version"]
        assert body["failure_type_models"] == sorted(config.FAILURE_MODES)
        assert body["code_revision"]  # commit của image, "unknown" khi chạy ngoài Docker
        assert body["contract_version"] == contract_version()


class TestPredictContract:
    def test_valid_record_fields_and_types(self, client, card):
        out = predict(client, RECORD)
        assert out["status"] == "OK"
        assert isinstance(out["risk_score"], float) and 0.0 <= out["risk_score"] <= 1.0
        assert out["model_version"] == card["model_version"]
        # Server so giá trị này với DataContract.CONTRACT_VERSION trước khi tin điểm
        assert out["contract_version"] == contract_version()
        assert set(out["failure_type_scores"]) == set(config.FAILURE_MODES)
        assert all(isinstance(v, float) for v in out["failure_type_scores"].values())
        assert out["explanations"] == []
        # Model không được trả quyết định cảnh báo: ngưỡng thuộc policy ở Server.
        assert "alert_level" not in out and "thresholds" not in out

    def test_matches_library_prediction(self, client, risk):
        import pandas as pd
        out = predict(client, HDF_RECORD)
        assert out["risk_score"] == pytest.approx(float(risk(pd.DataFrame([HDF_RECORD]))[0]), abs=1e-6)

    def test_physical_failure_scores_high(self, client, alert_threshold):
        assert predict(client, HDF_RECORD)["risk_score"] >= alert_threshold

    @pytest.mark.parametrize("bad", [
        {"Type": "L", "Torque [Nm]": 10.0},              # thiếu trường
        {**RECORD, "Air temperature [K]": 400.0},          # ngoài khoảng
        {**RECORD, "Torque [Nm]": None},                    # null
        {**RECORD, "Type": "X"},                            # Type sai
        {**RECORD, "Tool wear [min]": "100"},               # sai kiểu
    ])
    def test_invalid_record_is_unreliable_never_normal(self, client, bad):
        out = predict(client, bad, explain=True)
        assert out["status"] == "UNRELIABLE"
        assert out["risk_score"] is None
        assert out["errors"], "phải nêu lý do để Server ghi log và hiển thị"
        assert out["explanations"] == []
        assert out["contract_version"] == contract_version(), "Server cần biết UNRELIABLE theo contract nào"

    def test_malformed_request_is_422(self, client):
        assert client.post("/predict", json={"explain": True}).status_code == 422


class TestExplanations:
    def test_top3_sorted_sensor_features(self, client):
        ex = predict(client, HDF_RECORD, explain=True)["explanations"]
        assert len(ex) == 3
        assert {e["feature"] for e in ex} <= set(serve.SENSOR_FEATURES)
        contrib = [e["contribution"] for e in ex]
        assert contrib == sorted(contrib, reverse=True)
        for e in ex:
            assert e["value"] == pytest.approx(HDF_RECORD[e["feature"]])

    def test_heat_dissipation_failure_is_explained_by_its_causes(self, client):
        # Ca tản nhiệt kém phải được giải thích bằng nhiệt độ hoặc tốc độ quay, không phải mô-men hay độ mòn dao.
        top = predict(client, HDF_RECORD, explain=True)["explanations"][0]["feature"]
        assert top in {"Air temperature [K]", "Process temperature [K]", "Rotational speed [rpm]"}


class TestLatency:
    @pytest.mark.parametrize("explain", [False, True])
    def test_p95_within_budget(self, client, explain):
        for _ in range(5):
            predict(client, RECORD, explain)
        ms = []
        for _ in range(100):
            t0 = time.perf_counter()
            predict(client, RECORD, explain)
            ms.append((time.perf_counter() - t0) * 1000)
        p95 = float(np.percentile(ms, 95))
        assert p95 <= MAX_P95_MS, f"p95 {p95:.1f} ms (explain={explain})"


class TestPredictBatch:
    """/predict_batch (Ch. 10: gộp nhiều dự đoán vào một lần gọi) phải cho đúng kết quả như /predict."""

    def test_matches_single_calls(self, client, splits):
        cols = ["Type", *serve.SENSOR_FEATURES]
        records = [{k: (v.item() if hasattr(v, "item") else v) for k, v in r.items()}
                   for r in splits.test[cols].head(50).to_dict("records")]
        records += [HDF_RECORD, {**RECORD, "Torque [Nm]": None}]
        body = client.post("/predict_batch", json={"records": records}).json()
        assert body["count"] == len(records)
        for rec, got in zip(records, body["results"], strict=True):
            single = predict(client, rec)
            single.pop("explanations")
            assert got == single

    def test_bad_record_does_not_spoil_batch(self, client):
        out = client.post("/predict_batch", json={"records": [RECORD, {"Type": "X"}, RECORD]}).json()["results"]
        assert [r["status"] for r in out] == ["OK", "UNRELIABLE", "OK"]
        assert out[1]["prediction"] is None and out[0] == out[2]

    def test_all_bad_records(self, client):
        out = client.post("/predict_batch", json={"records": [{}, {"Type": "L"}]}).json()["results"]
        assert all(r["status"] == "UNRELIABLE" and r["risk_score"] is None for r in out)

    @pytest.mark.parametrize("n", [0, serve.MAX_BATCH + 1])
    def test_batch_size_limits(self, client, n):
        assert client.post("/predict_batch", json={"records": [RECORD] * n}).status_code == 422
