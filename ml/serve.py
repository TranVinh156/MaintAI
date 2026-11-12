"""ML Component dạng dịch vụ HTTP (khối "ML Component" trong hình 1, bước 3–4).

Bọc nguyên src/predict.py: model CHỈ trả score; ngưỡng/policy thuộc tầng server.
Thêm phần giải thích top-3 cho cảnh báo (prediction_explanations) bằng phương pháp
occlusion: thay từng đặc trưng cảm biến gốc bằng trung vị của dữ liệu huấn luyện, đo mức
risk_score giảm đi. Đây là xấp xỉ, không phải SHAP: không cần thêm thư viện, đủ để kỹ thuật
viên biết đại lượng nào đẩy rủi ro lên, và chỉ tính khi được yêu cầu.

Chạy:  uvicorn serve:app --port 8001   (trong thư mục ml/)
"""
from contextlib import asynccontextmanager
from functools import lru_cache

import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from src import config
from src.data import engineer_features, load_raw, make_splits, validate_record
from src.predict import _load, predict

SENSOR_FEATURES = [
    "Air temperature [K]", "Process temperature [K]", "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]",
]



@asynccontextmanager
async def lifespan(_: FastAPI):
    _load(None)       # nạp model và tính baseline trước request đầu tiên
    _baseline()
    yield


app = FastAPI(title="MaintAI ML Component", version="1.0.0", lifespan=lifespan)


@lru_cache(maxsize=1)
def _baseline() -> dict[str, float]:
    # Trung vị trên TẬP TRAIN (cùng protocol chia 60/20/20, seed cố định) — không nhìn test.
    train = make_splits(load_raw()).train
    return {f: float(train[f].median()) for f in SENSOR_FEATURES}


def _explain(record: dict, risk: float) -> list[dict]:
    _card, binary, _modes = _load(None)
    rows = []
    for f in SENSOR_FEATURES:
        alt = dict(record)
        alt[f] = _baseline()[f]
        rows.append(alt)
    probs = binary.predict_proba(engineer_features(pd.DataFrame(rows)))[:, 1]
    contrib = [
        {"feature": f, "value": float(record[f]), "contribution": round(risk - float(p), 6)}
        for f, p in zip(SENSOR_FEATURES, probs, strict=True)
    ]
    contrib.sort(key=lambda c: c["contribution"], reverse=True)
    return contrib[:3]


class PredictIn(BaseModel):
    record: dict = Field(description="6 trường gốc: Type + 5 giá trị cảm biến (tên cột AI4I)")
    explain: bool = False


@app.get("/health")
def health():
    card, _b, modes = _load(None)
    return {"status": "ok", "model_version": card["model_version"], "algorithm": card["selected_model"],
            "failure_type_models": sorted(modes), "sklearn_version": card["sklearn_version"]}


@app.post("/predict")
def predict_endpoint(body: PredictIn):
    out = predict(body.record)
    out["explanations"] = []
    if out["status"] == "OK" and body.explain:
        out["explanations"] = _explain(body.record, out["risk_score"])
    return out


@app.post("/validate")
def validate_endpoint(body: PredictIn):
    return {"errors": validate_record(body.record), "valid_types": sorted(config.VALID_TYPES)}
