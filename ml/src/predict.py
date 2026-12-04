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
from pathlib import Path

import joblib

from . import registry
from .data import contract_version, engineer_features, validate_record
from .policy import apply_policy, load_policy


@lru_cache(maxsize=1)
def _active() -> tuple[Path, str]:
    # Chọn phiên bản MỘT lần khi nạp (xem src/registry.py); đổi phiên bản = khởi động lại dịch vụ.
    # Kiểm niêm phong trước khi joblib.load: file lệch manifest thì không nạp, dịch vụ không khởi động.
    d, source = registry.resolve()
    registry.verify(d)
    return d, source


def active_models_dir() -> Path:
    """Thư mục của phiên bản đang phục vụ."""
    return _active()[0]


def active_model_source() -> str:
    """Phiên bản được chọn từ đâu: biến môi trường, registry.json hay models/."""
    return _active()[1]


def _load(models_dir: str | None):
    d = active_models_dir() if models_dir is None else Path(models_dir)
    return _load_dir(str(d.resolve()))


@lru_cache(maxsize=8)
def _load_dir(models_dir: str):
    d = Path(models_dir)
    card = json.loads((d / "model_card.json").read_text(encoding="utf-8"))
    binary = joblib.load(d / "binary_model.joblib")
    mode_models = joblib.load(d / "failure_type_models.joblib")
    return card, binary, mode_models


def predict(record: dict, models_dir=None) -> dict:
    return predict_many([record], models_dir)[0]


def predict_many(records: list[dict], models_dir=None) -> list[dict]:
    """Dự đoán nhiều bản ghi trong một lần gọi mô hình; kết quả từng phần tử giống hệt predict().

    Bản ghi lỗi nhận UNRELIABLE riêng, không làm hỏng các bản ghi hợp lệ cùng lô.
    """
    card, binary, mode_models = _load(str(models_dir) if models_dir else None)
    version = card["model_version"]
    contract = contract_version()  # Server so với DataContract.CONTRACT_VERSION, lệch thì chấm bằng luật

    errors = [validate_record(r) for r in records]
    out: list[dict] = [
        {
            "status": "UNRELIABLE",
            "errors": e,
            "prediction": None,
            "risk_score": None,
            "failure_type_scores": None,
            "model_version": version,
            "contract_version": contract,
        } if e else {}
        for e in errors
    ]
    ok = [i for i, e in enumerate(errors) if not e]
    if not ok:
        return out

    X = engineer_features(__import__("pandas").DataFrame([records[i] for i in ok]))
    p = binary.predict_proba(X)[:, 1]
    type_p = {mode: m.predict_proba(X)[:, 1] for mode, m in mode_models.items()}

    for row, i in enumerate(ok):
        risk = float(p[row])
        out[i] = {
            "status": "OK",
            "prediction": int(risk >= 0.5),
            "risk_score": round(risk, 6),
            "failure_type_scores": {k: round(float(v[row]), 6) for k, v in type_p.items()},
            "model_version": version,
            "contract_version": contract,
        }
    return out


def decide_hybrid(record: dict, models_dir=None, policy=None, cfg=None) -> dict:
    """Mức cảnh báo hybrid: điểm ML cộng luật vật lý làm lưới an toàn (bảng quyết định ở src/hybrid.py)."""
    from . import hybrid
    from .rules import rule_flags
    out = predict(record, models_dir)
    flags = rule_flags(record) if out["status"] == "OK" else None
    out.update(hybrid.decide(out["risk_score"], flags, policy or load_policy(models_dir), cfg or hybrid.load(models_dir)))
    return out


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
