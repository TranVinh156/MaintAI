"""Nạp, kiểm tra chất lượng và chia dữ liệu AI4I theo protocol chung."""
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split

from . import config


@dataclass
class Split:
    train: pd.DataFrame
    val: pd.DataFrame
    test: pd.DataFrame


def load_raw(path=None) -> pd.DataFrame:
    # Đọc config.DATA_PATH lúc gọi, không gắn cứng lúc import, để pipeline và test trỏ được sang file khác.
    df = pd.read_csv(path or config.DATA_PATH)
    if df.duplicated(subset=["UDI"]).any():
        raise ValueError("UDI trùng lặp — dữ liệu không hợp lệ")
    return df


def contract_version() -> str:
    """Định danh data contract của dịch vụ: tên 6 đặc trưng, khoảng hợp lệ, loại máy.

    maintai-contract-<8 hex của JSON gọn, khóa sắp xếp>, cùng cách tính với rules.rules_version(). /predict trả giá
    trị này trong mỗi kết quả; Server so với DataContract.CONTRACT_VERSION và chấm bằng luật khi lệch
    (CONTRACT_MISMATCH), vì khi đó hai phía hiểu bản ghi khác nhau. tests/test_traceability.py kiểm hai phía.
    """
    payload = json.dumps({"features": config.RAW_FEATURES, "ranges": config.VALID_RANGES,
                          "types": sorted(config.VALID_TYPES)}, sort_keys=True, separators=(",", ":"))
    return "maintai-contract-" + hashlib.sha256(payload.encode()).hexdigest()[:8]


def validate_record(record: dict) -> list[str]:
    """Kiểm tra 1 bản ghi đầu vào cho inference. Trả về danh sách lỗi (rỗng = hợp lệ)."""
    errors = []
    for col, (lo, hi) in config.VALID_RANGES.items():
        v = record.get(col)
        if v is None or (isinstance(v, (float, np.floating)) and np.isnan(v)):
            errors.append(f"thiếu/giá trị null: {col}")
        elif isinstance(v, bool) or not isinstance(v, (int, float, np.integer, np.floating)):
            # chuỗi, list, bool... phải bị chặn ở đây, không được để phép so sánh ném lỗi
            errors.append(f"không phải số: {col}={v!r}")
        elif not np.isfinite(v):
            errors.append(f"giá trị vô hạn: {col}={v}")
        elif not (lo <= v <= hi):
            errors.append(f"ngoài khoảng hợp lệ [{lo}, {hi}]: {col}={v}")
    t = record.get("Type")
    if t not in config.VALID_TYPES:
        errors.append(f"Type không hợp lệ: {t}")
    return errors


def engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    """Đặc trưng đầu vào CHỈ từ 6 cột cho phép + các đặc trưng vật lý suy ra.

    Không dùng UDI, Product ID, Machine failure, TWF/HDF/PWF/OSF/RNF.
    """
    out = df.copy()
    out["Type"] = out["Type"].astype(str)
    out["Type_L"] = (out["Type"] == "L").astype(int)
    out["Type_M"] = (out["Type"] == "M").astype(int)
    out["Type_H"] = (out["Type"] == "H").astype(int)

    # Công suất tính toán (W) = Torque [Nm] * omega [rad/s]
    out["Power [W]"] = out["Torque [Nm]"] * out["Rotational speed [rpm]"] * 2 * np.pi / 60
    # Chênh lệch nhiệt độ: tín hiệu tản nhiệt
    out["TempDiff [K]"] = out["Process temperature [K]"] - out["Air temperature [K]"]
    # Biến dạng (strain proxy): tích torque × mòn dao
    out["Strain [minNm]"] = out["Torque [Nm]"] * out["Tool wear [min]"]
    # Biến dạng chuẩn hóa theo giới hạn vật liệu của từng loại máy (L/M/H) —
    # giới hạn lấy từ thông số kỹ thuật công bố của dataset (kiến thức miền)
    out["StrainRatio"] = out["Strain [minNm]"] / out["Type"].map(config.RULES["OSF_minNm"])

    features = [
        "Type_L", "Type_M", "Type_H",
        "Air temperature [K]", "Process temperature [K]",
        "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]",
        "Power [W]", "TempDiff [K]", "Strain [minNm]", "StrainRatio",
    ]
    return out[features]


def make_splits(df: pd.DataFrame, seed: int = config.RANDOM_STATE) -> Split:
    """Chia stratified theo Machine failure: 60/20/20, seed cố định (protocol chung)."""
    y = df[config.TARGET]
    rest, test = train_test_split(
        df, test_size=config.SPLIT["test"], stratify=y, random_state=seed
    )
    train, val = train_test_split(
        rest,
        test_size=config.SPLIT["val"] / (config.SPLIT["train"] + config.SPLIT["val"]),
        stratify=rest[config.TARGET],
        random_state=seed,
    )
    return Split(train=train.reset_index(drop=True), val=val.reset_index(drop=True), test=test.reset_index(drop=True))


def splits_from_file(df: pd.DataFrame, split_path) -> Split:
    """Chia theo file protocol chung: CSV hai cột UDI, split (train | val | test).

    Mọi UDI phải có mặt đúng một lần; thiếu hoặc thừa đều là lỗi, không tự đoán.
    """
    spec = pd.read_csv(split_path)
    if set(spec.columns) != {"UDI", "split"}:
        raise ValueError(f"file chia dữ liệu phải có đúng hai cột UDI, split: {list(spec.columns)}")
    if spec["UDI"].duplicated().any():
        raise ValueError("file chia dữ liệu có UDI trùng")
    if set(spec["UDI"]) != set(df["UDI"]):
        raise ValueError("file chia dữ liệu không phủ đúng các UDI của dataset")
    bad = set(spec["split"]) - {"train", "val", "test"}
    if bad:
        raise ValueError(f"giá trị split không hợp lệ: {sorted(bad)}")
    merged = df.merge(spec, on="UDI", how="left", validate="one_to_one")
    part = {name: merged[merged["split"] == name].drop(columns="split").reset_index(drop=True)
            for name in ("train", "val", "test")}
    return Split(**part)


def split_source(seed: int = config.RANDOM_STATE, split_path=None) -> dict:
    """Mô tả protocol chia đã dùng, ghi vào model card và báo cáo để đối chiếu."""
    if split_path is None:
        return {"type": "random_stratified", "seed": seed, **config.SPLIT}
    return {"type": "file", "sha256": hashlib.sha256(Path(split_path).read_bytes()).hexdigest()}


def load_split(seed: int = config.RANDOM_STATE, split_path=None) -> tuple[Split, dict]:
    """Nạp dữ liệu, chia, và trả về kèm thống kê kiểm soát.

    Có split_path thì dùng file protocol chung; không có thì chia ngẫu nhiên phân tầng 60/20/20.
    """
    raw = load_raw()
    splits = make_splits(raw, seed) if split_path is None else splits_from_file(raw, split_path)
    stats = {
        "n_total": len(raw),
        "n_failure": int(raw[config.TARGET].sum()),
        "failure_rate": float(raw[config.TARGET].mean()),
        "n_train": len(splits.train),
        "n_val": len(splits.val),
        "n_test": len(splits.test),
        "failures_train": int(splits.train[config.TARGET].sum()),
        "failures_val": int(splits.val[config.TARGET].sum()),
        "failures_test": int(splits.test[config.TARGET].sum()),
        "seed": seed,
        "split_source": split_source(seed, split_path),
    }
    return splits, stats
