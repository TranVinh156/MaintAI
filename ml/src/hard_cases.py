"""Bộ ca khó (hard cases, mục 6 CHỦ ĐỀ 3): các vùng dữ liệu mô hình dễ sai.

- twf_window: dao mòn 200–240 phút, nơi hỏng mòn dao xảy ra ngẫu nhiên.
- near_hdf / near_pwf / near_osf: sát ngưỡng luật vật lý sinh dữ liệu AI4I.
- near_threshold: risk score sát ngưỡng cảnh báo, nơi một thay đổi rất nhỏ đổi quyết định.

Các nhóm có thể chồng lên nhau. Chỉ dùng để BÁO CÁO, không dùng để chọn mô hình hay ngưỡng.
"""
import numpy as np
import pandas as pd

from . import config

# Biên của "sát ngưỡng". Đổi các giá trị này thì ghi lý do.
HDF_DT_MARGIN_K = 0.5
HDF_RPM_MARGIN = 40
RELATIVE_MARGIN = 0.05        # 5% quanh ngưỡng công suất và ngưỡng quá tải
RISK_MARGIN = 0.05            # ±0,05 quanh ngưỡng cảnh báo


def masks(df: pd.DataFrame, risk=None, threshold=None) -> dict[str, np.ndarray]:
    """Trả về {tên nhóm: mảng bool} trên các dòng của df."""
    dt = df["Process temperature [K]"] - df["Air temperature [K]"]
    rpm = df["Rotational speed [rpm]"]
    power = df["Torque [Nm]"] * rpm * 2 * np.pi / 60
    strain = df["Torque [Nm]"] * df["Tool wear [min]"]
    limit = df["Type"].map(config.RULES["OSF_minNm"])
    lo_w, hi_w = config.RULES["TWF_wear_min"]
    dt_lim, rpm_lim = config.RULES["HDF_delta_T_K"], config.RULES["HDF_speed_rpm"]
    p_lo, p_hi = config.RULES["PWF_power_W"]

    out = {
        "twf_window": df["Tool wear [min]"].between(lo_w, hi_w),
        "near_hdf": (((dt - dt_lim).abs() <= HDF_DT_MARGIN_K) & (rpm < rpm_lim + HDF_RPM_MARGIN))
        | (((rpm - rpm_lim).abs() <= HDF_RPM_MARGIN) & (dt < dt_lim + HDF_DT_MARGIN_K)),
        "near_pwf": ((power - p_lo).abs() <= RELATIVE_MARGIN * p_lo) | ((power - p_hi).abs() <= RELATIVE_MARGIN * p_hi),
        "near_osf": (strain - limit).abs() <= RELATIVE_MARGIN * limit,
    }
    out = {k: np.asarray(v, dtype=bool) for k, v in out.items()}
    if risk is not None and threshold is not None:
        out["near_threshold"] = np.abs(np.asarray(risk) - threshold) <= RISK_MARGIN
    return out
