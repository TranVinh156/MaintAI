"""API suy luận MaintAI ML.

Đầu vào: 1 bản ghi cảm biến với 6 trường cho phép
  (Type, Air temperature [K], Process temperature [K], Rotational speed [rpm],
   Torque [Nm], Tool wear [min]).

Đầu ra (output contract theo CHỦ ĐỀ 3):
  - prediction: 0/1 (Normal/Failure)
  - risk_score: xác suất failure từ mô hình
  - model_version: định danh phiên bản mô hình + ngưỡng
  - alert_level: INSPECT / WATCH / NORMAL (đề xuất mức, tầng cảnh báo quyết định)
  - failure_type_scores: xác suất TWF/HDF/PWF/OSF (extension hỗ trợ chẩn đoán)

Fail-safe (FR-08/REQ-03): bản ghi thiếu trường, null, ngoài khoảng hợp lệ hoặc
Type sai -> status UNRELIABLE, KHÔNG BAO GIỜ trả về prediction Normal.
"""
import json
from functools import lru_cache

import joblib

from . import config
from .data import engineer_features, validate_record


@lru_cache(maxsize=8)
def _load(models_dir: str):
    d = config.MODELS_DIR if models_dir is None else __import__("pathlib").Path(models_dir)
    card = json.loads((d / "model_card.json").read_text(encoding="utf-8"))
    binary = joblib.load(d / "binary_model.joblib")
    mode_models = joblib.load(d / "failure_type_models.joblib")
    return card, binary, mode_models


def predict(record: dict, models_dir=None) -> dict:
    card, binary, mode_models = _load(str(models_dir) if models_dir else None)
    version = card["model_version"]
    t_alert = card["thresholds"]["alert"]
    t_watch = card["thresholds"]["watch"]

    errors = validate_record(record)
    if errors:
        return {
            "status": "UNRELIABLE",
            "errors": errors,
            "prediction": None,
            "risk_score": None,
            "alert_level": "UNRELIABLE",
            "failure_type_scores": None,
            "model_version": version,
        }

    df = __import__("pandas").DataFrame([record])
    X = engineer_features(df)
    p = float(binary.predict_proba(X)[0, 1])

    if p >= t_alert:
        level, label = "INSPECT", 1
    elif p >= t_watch:
        level, label = "WATCH", 0
    else:
        level, label = "NORMAL", 0

    type_scores = {
        mode: float(m.predict_proba(X)[0, 1]) for mode, m in mode_models.items()
    }

    return {
        "status": "OK",
        "prediction": label,
        "risk_score": round(p, 6),
        "alert_level": level,
        "failure_type_scores": {k: round(v, 6) for k, v in type_scores.items()},
        "model_version": version,
        "thresholds": {"alert": t_alert, "watch": t_watch},
    }


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")  # console Windows mặc định không in được tiếng Việt
    example_normal = {
        "Type": "L",
        "Air temperature [K]": 298.1,
        "Process temperature [K]": 308.6,
        "Rotational speed [rpm]": 1551,
        "Torque [Nm]": 42.8,
        "Tool wear [min]": 0,
    }
    example_bad = {
        "Type": "L",
        "Air temperature [K]": 400.0,  # ngoài khoảng hợp lệ
        "Process temperature [K]": 308.6,
    }
    print(json.dumps(predict(example_normal), indent=2, ensure_ascii=False))
    print(json.dumps(predict(example_bad), indent=2, ensure_ascii=False))
