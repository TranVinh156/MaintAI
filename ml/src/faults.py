"""Bộ dữ liệu lỗi có chủ đích (Ch. 16; CHỦ ĐỀ 3: "100% trường hợp dữ liệu sai nghiêm trọng
trong bộ kiểm thử phải bị phát hiện và không được trả về trạng thái Normal").

SEVERE_FAULTS: lỗi nghiêm trọng mà data contract PHẢI bắt (validate_record trả lỗi).
SILENT_FAULTS: lỗi đổi đơn vị nhưng giá trị vẫn trong khoảng hợp lệ. Kiểm tra schema KHÔNG bắt
được theo bản chất (Ch. 16: schema kiểm định dạng, không kiểm đúng sai); phải phát hiện bằng drift
trên nhiều bản ghi (src/drift.py).
"""
import math

import numpy as np

from . import config

SENSORS = list(config.VALID_RANGES)


def _drop(col):
    return lambda r: {k: v for k, v in r.items() if k != col}


def _set(col, value):
    return lambda r: {**r, col: value}


def _celsius(col):
    return lambda r: {**r, col: round(r[col] - 273.15, 2)}


def _as_string(col):
    return lambda r: {**r, col: str(r[col])}


def _as_list(col):
    return lambda r: {**r, col: [r[col]]}


def _rad_per_s(r):
    return {**r, "Rotational speed [rpm]": round(r["Rotational speed [rpm]"] * 2 * math.pi / 60, 2)}


SEVERE_FAULTS = {
    **{f"missing:{c}": _drop(c) for c in ["Type", *SENSORS]},
    **{f"null:{c}": _set(c, None) for c in SENSORS},
    **{f"nan:{c}": _set(c, math.nan) for c in SENSORS},
    **{f"inf:{c}": _set(c, math.inf) for c in SENSORS},
    **{f"neg_inf:{c}": _set(c, -math.inf) for c in SENSORS},
    **{f"string:{c}": _as_string(c) for c in SENSORS},
    **{f"bool:{c}": _set(c, True) for c in SENSORS},
    **{f"list:{c}": _as_list(c) for c in SENSORS},
    **{f"above_range:{c}": _set(c, config.VALID_RANGES[c][1] * 1.5 + 1) for c in SENSORS},
    **{f"below_range:{c}": _set(c, config.VALID_RANGES[c][0] - 50) for c in SENSORS},
    "celsius:Air temperature [K]": _celsius("Air temperature [K]"),
    "celsius:Process temperature [K]": _celsius("Process temperature [K]"),
    "rad_per_s:Rotational speed [rpm]": _rad_per_s,
    "type:unknown": _set("Type", "X"),
    "type:lowercase": lambda r: {**r, "Type": r["Type"].lower()},
    "type:empty": _set("Type", ""),
    "type:null": _set("Type", None),
}

SILENT_FAULTS = {
    "kNm:Torque [Nm]": lambda r: {**r, "Torque [Nm]": r["Torque [Nm]"] / 1000},
    "hours:Tool wear [min]": lambda r: {**r, "Tool wear [min]": round(r["Tool wear [min]"] / 60, 2)},
}


def base_records(df, n=200, seed=0) -> list[dict]:
    """Lấy n bản ghi hợp lệ làm gốc để làm hỏng (seed cố định để tái lập)."""
    cols = ["Type", *SENSORS]
    rows = df[cols].sample(min(n, len(df)), random_state=seed).to_dict("records")
    return [{k: (v.item() if isinstance(v, np.generic) else v) for k, v in r.items()} for r in rows]


def corrupt(records, faults=SEVERE_FAULTS):
    """Sinh (tên lỗi, bản ghi gốc, bản ghi lỗi) cho mọi tổ hợp bản ghi × kiểu lỗi."""
    for name, fn in faults.items():
        for r in records:
            yield name, r, fn(dict(r))
