"""Rule-based cảnh báo hỏng hóc — baseline bắt buộc phải so sánh.

Quy tắc vật lý lấy từ mô tả quá trình sinh dữ liệu của UCI AI4I 2020
(kiến thức về quy trình, KHÔNG đọc nhãn khi chạy):
- HDF (tản nhiệt kém): Delta T < 8.6 K và tốc độ quay < 1380 rpm
- PWF (lỗi công suất): Power < 3500 W hoặc > 9000 W
- OSF (quá tải): Torque x Tool wear > 11.000 / 12.000 / 13.000 minNm (L/M/H)
- TWF (mòn dao): Tool wear trong khoảng 200–240 min
- RNF: ngẫu nhiên, KHÔNG dự đoán được (ngoài phạm vi theo W1 report)

Đây là baseline "mạnh có chủ đích": AI4I là dữ liệu tổng hợp sinh từ đúng các
quy tắc này, nên so sánh với rule baseline là bắt buộc để trả lời trung thực
câu hỏi "ML có cần thiết không".
"""
import hashlib
import json

import numpy as np
import pandas as pd

from . import config


def rules_version(params: dict | None = None) -> str:
    """Định danh bộ tham số luật: maintai-rules-<8 hex của JSON gọn, khóa sắp xếp>.

    Backend ghi cùng giá trị ở RuleEngine.RULES_VERSION; tests/test_traceability.py so hai phía. Bảng
    decision_versions ghi phiên bản luật mà quyết định hybrid được chọn trên đó; backend không áp quyết định
    nếu luật của nó khác (HotPathService).
    """
    payload = json.dumps(config.RULES if params is None else params, sort_keys=True, separators=(",", ":"))
    return "maintai-rules-" + hashlib.sha256(payload.encode()).hexdigest()[:8]


def rule_alert(df: pd.DataFrame) -> pd.DataFrame:
    """Trả về DataFrame: alert (0/1), core (HDF|PWF|OSF), hdf, pwf, osf, twf.

    df cần các cột gốc cho phép: Type, nhiệt độ, tốc độ, torque, tool wear.
    Hai biến thể so sánh:
    - core: chỉ 3 quy tắc vật lý chặt (HDF, PWF, OSF)
    - alert: core + cửa sổ mòn dao TWF [200, 240] (bắt thêm TWF nhưng nhiễu)
    """
    delta_t = df["Process temperature [K]"] - df["Air temperature [K]"]
    power = df["Torque [Nm]"] * df["Rotational speed [rpm]"] * 2 * np.pi / 60
    strain = df["Torque [Nm]"] * df["Tool wear [min]"]
    osf_limit = df["Type"].map(config.RULES["OSF_minNm"])

    hdf = (delta_t < config.RULES["HDF_delta_T_K"]) & (
        df["Rotational speed [rpm]"] < config.RULES["HDF_speed_rpm"]
    )
    lo, hi = config.RULES["PWF_power_W"]
    pwf = (power < lo) | (power > hi)
    osf = strain > osf_limit
    wear_lo, wear_hi = config.RULES["TWF_wear_min"]
    twf = df["Tool wear [min]"].between(wear_lo, wear_hi)
    core = hdf | pwf | osf

    return pd.DataFrame(
        {
            "core": core.astype(int),
            "hdf": hdf.astype(int),
            "pwf": pwf.astype(int),
            "osf": osf.astype(int),
            "twf": twf.astype(int),
            "alert": (core | twf).astype(int),
        },
        index=df.index,
    )


def rule_modes(df: pd.DataFrame) -> pd.DataFrame:
    """Cờ từng loại lỗi cho rule baseline (so sánh chẩn đoán với extension ML)."""
    r = rule_alert(df)
    return r[["twf", "hdf", "pwf", "osf"]]


def expected_alert_rate_on(df: pd.DataFrame) -> float:
    return float(rule_alert(df)["alert"].mean())


def rule_flags(record: dict) -> dict:
    """Cờ luật cho MỘT bản ghi hợp lệ, cùng code với rule_alert để hai đường không lệch nhau.

    Trả {"core", "hdf", "pwf", "osf", "twf"} dạng bool. Bản ghi phải qua validate_record trước.
    """
    row = rule_alert(pd.DataFrame([record])).iloc[0]
    return {k: bool(row[k]) for k in ("core", "hdf", "pwf", "osf", "twf")}
