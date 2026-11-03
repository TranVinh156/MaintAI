"""API suy luận MaintAI ML — mô hình CHỈ trả score, không chứa ngưỡng.

Đầu vào: 1 bản ghi cảm biến với 6 trường cho phép
  (Type, Air temperature [K], Process temperature [K], Rotational speed [rpm],
   Torque [Nm], Tool wear [min]).

Tách responsibilities (feedback nhóm):
- predict()        -> risk_score + prediction (nhãn nội tại @0.5) + model_version
                      + failure_type_scores. KHÔNG so ngưỡng cảnh báo.
- apply_policy()   -> tầng server so risk_score với ngưỡng trong policy.json
                      (policy_version riêng) để quyết định NORMAL/WATCH/INSPECT.
                      Thay ngưỡng = thay policy, KHÔNG phải thay model.

`prediction` là nhãn phân loại nội tại của mô hình tại 0.5 — thuộc về model,
chỉ đổi khi tái huấn luyện (đáp ứng output contract FR-02). Quyết định cảnh
báo vận hành dùng apply_policy.

Fail-safe (FR-08/REQ-03): bản ghi thiếu trường, null, ngoài khoảng hợp lệ hoặc
Type sai -> status UNRELIABLE, KHÔNG BAO GIỜ trả về prediction Normal.
"""
import json
from functools import lru_cache

import joblib

from . import config
from .data import engineer_features, validate_record
from .policy import apply_policy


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

    errors = validate_record(record)
    if errors:
        return {
            "status": "UNRELIABLE",
            "errors": errors,
            "prediction": None,
            "risk_score": None,
            "failure_type_scores": None,
            "model_version": version,
        }

    df = __import__("pandas").DataFrame([record])
    X = engineer_features(df)
    p = float(binary.predict_proba(X)[0, 1])

    type_scores = {
        mode: float(m.predict_proba(X)[0, 1]) for mode, m in mode_models.items()
    }

    return {
        "status": "OK",
        "prediction": int(p >= 0.5),
        "risk_score": round(p, 6),
        "failure_type_scores": {k: round(v, 6) for k, v in type_scores.items()},
        "model_version": version,
    }


def predict_and_decide(record: dict, models_dir=None, policy=None) -> dict:
    """Luồng server đầy đủ: ML trả score -> policy so ngưỡng -> mức cảnh báo."""
    out = predict(record, models_dir)
    out.update(apply_policy(out["risk_score"], policy))
    return out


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
    print("predict() — model layer:")
    print(json.dumps(predict(example_normal), indent=2, ensure_ascii=False))
    print(json.dumps(predict(example_bad), indent=2, ensure_ascii=False))
    print("predict_and_decide() — model + policy:")
    print(json.dumps(predict_and_decide(example_normal), indent=2, ensure_ascii=False))
    print(json.dumps(predict_and_decide(example_bad), indent=2, ensure_ascii=False))
