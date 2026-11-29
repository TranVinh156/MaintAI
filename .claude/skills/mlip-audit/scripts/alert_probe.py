"""Các phép đo phụ đã dùng khi đối chiếu MaintAI với sách MLiP.

  --splits      recall/precision/FP trên train, val, test tại ngưỡng alert
                (simulator phát lại cả dòng train → chỉ số trực tuyến bị đẹp quá, G14)
  --by-type     phân rã cảnh báo test theo loại hỏng mà model dự đoán (G20)
  --signatures  số chữ ký brief khác nhau trên toàn bộ AI4I, tái hiện giải thích occlusion của
                serve.py và khoá cache của OutboxWorker: (loại hỏng, loại máy, top-3 nguyên nhân) (G22)
  --all         chạy tất cả

Chạy với thư mục làm việc là ml/:
    cd ml && <venv-python> ../.claude/skills/mlip-audit/scripts/alert_probe.py --all
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path.cwd()))
from src.data import engineer_features, load_raw, load_split, make_splits  # noqa: E402


def _models_dir() -> Path:
    """Thư mục phiên bản đang phục vụ: models/<MODEL_VERSION>/ theo src/registry.py; repo cũ thì models/."""
    try:
        from src.registry import resolve  # có từ commit 60e7cdc (2026-11-12)
        return resolve()[0]
    except ImportError:
        return Path("models")

SENSORS = ["Air temperature [K]", "Process temperature [K]", "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]"]


def load():
    model = joblib.load(_models_dir() / "binary_model.joblib")
    modes = joblib.load(_models_dir() / "failure_type_models.joblib")
    alert_t = json.loads((_models_dir() / "policy.json").read_text(encoding="utf-8"))["thresholds"]["alert"]
    return model, modes, alert_t


def top_type(modes, df):
    X = engineer_features(df)
    return pd.DataFrame({k: v.predict_proba(X)[:, 1] for k, v in modes.items()}, index=df.index).idxmax(axis=1)


def splits_report(model, alert_t):
    s, _ = load_split()
    print("== Chỉ số theo tập tại ngưỡng alert")
    for name, df in (("train", s.train), ("val", s.val), ("test", s.test)):
        y = df["Machine failure"].to_numpy()
        pred = model.predict_proba(engineer_features(df))[:, 1] >= alert_t
        tp, fp = int((pred & (y == 1)).sum()), int((pred & (y == 0)).sum())
        # fp/1000 hợp lệ = chia cho mọi bản ghi (định nghĩa của đề bài, khớp REPORT.md)
        print(f" {name:5s} n={len(y)} recall={tp / y.sum():.3f} precision={tp / (tp + fp):.3f} "
              f"fp/1000_hợp_lệ={1000 * fp / len(y):.1f}")


def by_type_report(model, modes, alert_t):
    s, _ = load_split()
    df = s.test
    a = df[model.predict_proba(engineer_features(df))[:, 1] >= alert_t]
    out = pd.DataFrame({"ft": top_type(modes, a), "fail": a["Machine failure"], "true_twf": a["TWF"]})
    print("\n== Cảnh báo test theo loại hỏng dự đoán")
    print(out.groupby("ft").agg(alerts=("fail", "size"), true_failures=("fail", "sum"), true_twf=("true_twf", "sum")))


def signatures_report(model, modes, alert_t):
    raw = load_raw()
    base = {f: float(make_splits(raw).train[f].median()) for f in SENSORS}
    p = model.predict_proba(engineer_features(raw))[:, 1]
    alerts, pa = raw[p >= alert_t], p[p >= alert_t]
    ft = top_type(modes, alerts).values
    sigs = Counter()
    for i, (_, row) in enumerate(alerts.iterrows()):
        alt = pd.DataFrame([dict(row) | {f: base[f]} for f in SENSORS])
        contrib = pa[i] - model.predict_proba(engineer_features(alt))[:, 1]
        sigs[(ft[i], row["Type"], tuple(np.array(SENSORS)[np.argsort(-contrib)[:3]]))] += 1
    print("\n== Chữ ký brief trên toàn bộ AI4I")
    print(f" cảnh báo INSPECT: {len(alerts)} | chữ ký khác nhau: {len(sigs)} | "
          f"top-10 chữ ký phủ {sum(c for _, c in sigs.most_common(10))} cảnh báo")
    print(" số chữ ký theo loại hỏng:", dict(Counter(k[0] for k in sigs)))


def main():
    ap = argparse.ArgumentParser()
    for flag in ("--splits", "--by-type", "--signatures", "--all"):
        ap.add_argument(flag, action="store_true")
    args = ap.parse_args()
    if not any(vars(args).values()):
        ap.error("chọn ít nhất một phép đo (hoặc --all)")
    model, modes, alert_t = load()
    if args.splits or args.all:
        splits_report(model, alert_t)
    if args.by_type or args.all:
        by_type_report(model, modes, alert_t)
    if args.signatures or args.all:
        signatures_report(model, modes, alert_t)


if __name__ == "__main__":
    main()
