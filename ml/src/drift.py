"""Phát hiện drift (Ch. 16 Data Quality; CHỦ ĐỀ 3 mục 6: "theo dõi phân bố dữ liệu và predictions").

So một cửa sổ dữ liệu mới với dữ liệu tham chiếu (tập train):
- PSI và kiểm định KS cho từng cảm biến và cho phân phối risk score (data drift).
- Tỉ lệ bản ghi UNRELIABLE tăng đột biến (dấu hiệu schema drift: đổi đơn vị, đổi định dạng).
Concept drift cần nhãn thật nên không phát hiện được ở đây; xem phản hồi của trưởng ca (Ch. 19).

Ngưỡng PSI theo quy ước thông dụng: < 0,1 không đáng kể, 0,1–0,2 cần theo dõi, ≥ 0,2 drift rõ.
Đã đo trên AI4I: 30 cửa sổ 1.000 bản ghi lấy ngẫu nhiên từ tập train có PSI lớn nhất 0,022,
nên ngưỡng 0,1 và 0,2 cách xa nhiễu lấy mẫu.
"""
import numpy as np
import pandas as pd
from scipy.stats import ks_2samp

from . import config
from .data import validate_record

PSI_WARN = 0.1
PSI_ALERT = 0.2
UNRELIABLE_ALERT_RATE = 0.05   # hơn 5% bản ghi bị chặn trong cửa sổ là bất thường
BINS = 10
_EPS = 1e-4


def psi(reference, current, bins=BINS) -> float:
    """Population Stability Index với bin theo phân vị của dữ liệu tham chiếu."""
    reference, current = np.asarray(reference, float), np.asarray(current, float)
    edges = np.unique(np.quantile(reference, np.linspace(0, 1, bins + 1)))
    edges[0], edges[-1] = -np.inf, np.inf
    ref = np.clip(np.histogram(reference, edges)[0] / len(reference), _EPS, None)
    cur = np.clip(np.histogram(current, edges)[0] / len(current), _EPS, None)
    return float(np.sum((cur - ref) * np.log(cur / ref)))


def level(value: float) -> str:
    return "ALERT" if value >= PSI_ALERT else "WARN" if value >= PSI_WARN else "OK"


def unreliable_rate(df: pd.DataFrame) -> float:
    cols = ["Type", *config.VALID_RANGES]
    records = df[cols].to_dict("records")
    return float(np.mean([bool(validate_record(r)) for r in records])) if records else 0.0


def drift_report(reference: pd.DataFrame, current: pd.DataFrame, risk_ref=None, risk_cur=None) -> dict:
    """Báo cáo drift của cửa sổ `current` so với `reference`.

    Chỉ tính PSI/KS trên bản ghi hợp lệ của cửa sổ; bản ghi lỗi được đếm riêng ở unreliable_rate.
    """
    rate = unreliable_rate(current)
    valid = current[[not validate_record(r) for r in current[["Type", *config.VALID_RANGES]].to_dict("records")]]
    features = {}
    for col in config.VALID_RANGES:
        value = psi(reference[col], valid[col]) if len(valid) else float("nan")
        features[col] = {
            "psi": round(value, 4),
            "ks_pvalue": float(ks_2samp(reference[col], valid[col]).pvalue) if len(valid) else float("nan"),
            "level": level(value),
        }
    report = {
        "n_reference": int(len(reference)),
        "n_current": int(len(current)),
        "unreliable_rate": round(rate, 4),
        "unreliable_level": "ALERT" if rate >= UNRELIABLE_ALERT_RATE else "OK",
        "features": features,
    }
    if risk_ref is not None and risk_cur is not None:
        value = psi(risk_ref, risk_cur)
        report["risk_score"] = {"psi": round(value, 4), "level": level(value)}
    levels = [f["level"] for f in features.values()] + [report["unreliable_level"]]
    levels += [report["risk_score"]["level"]] if "risk_score" in report else []
    report["overall"] = "ALERT" if "ALERT" in levels else "WARN" if "WARN" in levels else "OK"
    return report
