"""ML Component dạng dịch vụ HTTP (khối "ML Component" trong hình 1, bước 3–4).

Bọc nguyên src/predict.py: model CHỈ trả score; ngưỡng/policy thuộc tầng server.
Thêm phần giải thích top-3 cho cảnh báo (prediction_explanations) bằng phương pháp
occlusion: thay từng đặc trưng cảm biến gốc bằng trung vị của dữ liệu huấn luyện, đo mức
risk_score giảm đi. Đây là xấp xỉ, không phải SHAP: không cần thêm thư viện, đủ để kỹ thuật
viên biết đại lượng nào đẩy rủi ro lên, và chỉ tính khi được yêu cầu.

Phiên bản mô hình chọn khi khởi động theo src/registry.py: biến MODEL_VERSION, rồi models/registry.json,
rồi các file đặt thẳng trong models/. Phiên bản không hợp lệ, hoặc file lệch niêm phong MANIFEST.json
(src/manifest.py), thì dịch vụ dừng ngay khi khởi động. /health trả manifest_sha256 là định danh của cả gói
và code_revision là commit đã build image (biến GIT_SHA, xem Dockerfile).

Chạy:  uvicorn serve:app --port 8001   (trong thư mục ml/)
       MODEL_VERSION=maintai-ml-b0f0d488 uvicorn serve:app --port 8001
"""
import os
from contextlib import asynccontextmanager
from functools import lru_cache

import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from src import config, hybrid, manifest
from src.data import contract_version, engineer_features, load_raw, make_splits, validate_record
from src.policy import load_policy
from src.predict import _load, active_model_source, active_models_dir, decide_hybrid, predict, predict_many

SENSOR_FEATURES = [
    "Air temperature [K]", "Process temperature [K]", "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]",
]
MAX_BATCH = 1000   # giới hạn một lô để một yêu cầu không chiếm dịch vụ quá lâu

@asynccontextmanager
async def lifespan(_: FastAPI):
    _load(None)       # chọn phiên bản, nạp model và tính baseline trước request đầu tiên; lỗi thì không khởi động
    _decision_config.cache_clear()
    _decision_config()
    _baseline()
    yield


app = FastAPI(title="MaintAI ML Component", version="1.0.0", lifespan=lifespan)


@lru_cache(maxsize=1)
def _decision_config() -> tuple[dict, dict]:
    """Policy và cấu hình hybrid của phiên bản đang phục vụ, đọc một lần khi khởi động."""
    return load_policy(), hybrid.load()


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


class PredictBatchIn(BaseModel):
    records: list[dict] = Field(min_length=1, max_length=MAX_BATCH, description="mỗi phần tử giống record của /predict")


@app.get("/health")
def health():
    card, _b, modes = _load(None)
    policy, cfg = _decision_config()
    return {"status": "ok", "model_version": card["model_version"], "model_source": active_model_source(),
            "manifest_sha256": manifest.manifest_sha256(active_models_dir()),
            "code_revision": os.environ.get("GIT_SHA") or "unknown",
            "contract_version": contract_version(),
            "policy_version": policy["policy_version"], "hybrid_version": cfg.get("hybrid_version"),
            "algorithm": card["selected_model"], "failure_type_models": sorted(modes),
            "sklearn_version": card["sklearn_version"]}


@app.post("/predict")
def predict_endpoint(body: PredictIn):
    out = predict(body.record)
    out["explanations"] = []
    if out["status"] == "OK" and body.explain:
        out["explanations"] = _explain(body.record, out["risk_score"])
    return out


@app.post("/predict_batch")
def predict_batch_endpoint(body: PredictBatchIn):
    """Nhiều bản ghi một lần, cho seed, simulator và đánh giá lại hàng loạt. Không kèm giải thích."""
    results = predict_many(body.records)
    return {"model_version": results[0]["model_version"], "count": len(results), "results": results}


@app.post("/decide")
def decide_endpoint(body: PredictIn):
    """Mức cảnh báo hybrid: điểm ML, luật vật lý làm lưới an toàn, tầng WATCH cho cửa sổ mòn dao.

    Trả mọi trường của /predict cộng alert_level, alert_source (ML, RULE, RULE_TWF, DATA), rule_hits,
    policy_version, hybrid_version. /predict giữ nguyên hợp đồng chỉ trả điểm cho Server.
    """
    policy, cfg = _decision_config()
    out = decide_hybrid(body.record, policy=policy, cfg=cfg)
    out["explanations"] = []
    if out["status"] == "OK" and body.explain:
        out["explanations"] = _explain(body.record, out["risk_score"])
    return out


@app.post("/validate")
def validate_endpoint(body: PredictIn):
    return {"errors": validate_record(body.record), "valid_types": sorted(config.VALID_TYPES)}
