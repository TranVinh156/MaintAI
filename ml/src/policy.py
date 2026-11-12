"""Chính sách ngưỡng cảnh báo — TÁCH RỜI khỏi mô hình.

Thiết kế:
- Mô hình (src/predict.py) chỉ trả `risk_score`, nhãn nội tại @0.5 và `model_version`.
- Tầng server/cảnh báo gọi `apply_policy(risk_score)` để so ngưỡng và quyết định
  mức cảnh báo. Ngưỡng nằm trong `policy.json` cạnh mô hình, `models/<phiên bản>/`, có `policy_version` riêng.

Vì sao tách: thay ngưỡng là quyết định vận hành của trưởng bảo trì (REQ-04),
xảy ra nhiều lần trong đời một mô hình. Nếu ngưỡng nằm trong model thì mỗi lần
chỉnh ngưỡng phải phát hành lại model — làm sai lệch versioning/audit (FR-09)
và giám sát drift theo phân phối risk_score (SPEC-05) cần score nguyên bản,
không phụ thuộc ngưỡng. Model chỉ tái huấn luyện khi dữ liệu thay đổi.
"""
import hashlib
import json
import math
import time
from pathlib import Path


POLICY_RULE = "INSPECT: p >= alert; WATCH: watch <= p < alert; NORMAL: p < watch"


def policy_version_from(thresholds: dict) -> str:
    h = hashlib.sha256()
    h.update(json.dumps(
        {
            "alert": round(thresholds["alert"], 10),
            "watch": round(thresholds["watch"], 10),
            "rule": POLICY_RULE,
        },
        sort_keys=True,
    ).encode())
    return f"maintai-policy-{h.hexdigest()[:8]}"


def build_policy(thresholds: dict, model_version: str, validation_metrics: dict) -> dict:
    """Dựng policy artifact sau khi chọn ngưỡng trên validation."""
    return {
        "policy_version": policy_version_from(thresholds),
        "thresholds": {k: float(v) for k, v in thresholds.items()},
        "policy": {
            "INSPECT": "p >= alert",
            "WATCH": "watch <= p < alert",
            "NORMAL": "p < watch",
        },
        "derived_from": {
            "model_version": model_version,
            "validation_metrics": validation_metrics,
        },
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }


def load_policy(models_dir=None) -> dict:
    """Policy đi kèm phiên bản mô hình đang phục vụ, trừ khi chỉ định thư mục khác."""
    if models_dir is None:
        from .predict import active_models_dir
        models_dir = active_models_dir()
    return json.loads((Path(models_dir) / "policy.json").read_text(encoding="utf-8"))


def apply_policy(risk_score, policy: dict | None = None) -> dict:
    """So risk_score với ngưỡng -> mức cảnh báo. Server gọi hàm này.

    risk_score None/NaN -> UNRELIABLE (không bao giờ suy ra Normal từ dữ liệu lỗi).
    """
    p = policy or load_policy()
    if risk_score is None or (isinstance(risk_score, float) and math.isnan(risk_score)):
        return {"alert_level": "UNRELIABLE", "policy_version": p["policy_version"]}
    t = p["thresholds"]
    if risk_score >= t["alert"]:
        level = "INSPECT"
    elif risk_score >= t["watch"]:
        level = "WATCH"
    else:
        level = "NORMAL"
    return {"alert_level": level, "policy_version": p["policy_version"]}
