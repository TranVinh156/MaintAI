"""Đánh giá CHÍNH SÁCH CẢNH BÁO ĐANG CHẠY của hot path (HotPathService.decide):
INSPECT nếu ML >= ngưỡng alert HOẶC luật cốt lõi (HDF|PWF|OSF) khớp.

So với ML riêng và luật riêng trên val/test, đếm số cảnh báo do luật "nâng mức",
và so điểm rủi ro hiển thị (×100 thành "%") với tỉ lệ hỏng thực theo nhóm INSPECT/WATCH.

Chạy với thư mục làm việc là ml/ (để import được gói `src`):
    cd ml && <venv-python> ../.claude/skills/mlip-audit/scripts/system_policy_eval.py
"""
import json
import sys
from pathlib import Path

import joblib

sys.path.insert(0, str(Path.cwd()))
from src.data import engineer_features, load_split  # noqa: E402
from src.rules import rule_alert  # noqa: E402


def _models_dir() -> Path:
    """Thư mục phiên bản đang phục vụ: models/<MODEL_VERSION>/ theo src/registry.py; repo cũ thì models/."""
    try:
        from src.registry import resolve  # có từ commit 60e7cdc (2026-11-12)
        return resolve()[0]
    except ImportError:
        return Path("models")


def metrics(y, pred):
    tp = int(((pred == 1) & (y == 1)).sum())
    fp = int(((pred == 1) & (y == 0)).sum())
    fn = int(((pred == 0) & (y == 1)).sum())
    tn = int(((pred == 0) & (y == 0)).sum())
    rec = tp / (tp + fn)
    prec = tp / (tp + fp) if tp + fp else float("nan")
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else float("nan")
    # Đề bài: "số cảnh báo sai trên 1.000 bản ghi hợp lệ" → chia cho mọi bản ghi (mọi dòng AI4I đều hợp lệ),
    # khớp REPORT.md (45/2000 = 22.5). fp_per_1000_neg (chia cho bản ghi không hỏng) chỉ để đối chiếu.
    return dict(TP=tp, FP=fp, FN=fn, recall=round(rec, 3), precision=round(prec, 3), f1=round(f1, 3),
                fp_per_1000_valid=round(1000 * fp / len(y), 1), fp_per_1000_neg=round(1000 * fp / (fp + tn), 1),
                flagged_pct=round(100 * (tp + fp) / len(y), 2))


def main():
    splits, _ = load_split()
    policy = json.loads((_models_dir() / "policy.json").read_text(encoding="utf-8"))
    alert_t, watch_t = policy["thresholds"]["alert"], policy["thresholds"]["watch"]
    model = joblib.load(_models_dir() / "binary_model.joblib")
    print(f"policy {policy['policy_version']} (alert {alert_t:.4f}, watch {watch_t:.4f})")

    for name, df in (("val", splits.val), ("test", splits.test)):
        y = df["Machine failure"].to_numpy()
        p = model.predict_proba(engineer_features(df))[:, 1]
        core = rule_alert(df)["core"].to_numpy()
        ml = (p >= alert_t).astype(int)
        system = ((ml == 1) | (core == 1)).astype(int)
        override = (core == 1) & (ml == 0)
        ml_only = (ml == 1) & (core == 0)
        print(f"\n== {name} (n={len(y)}, hỏng={int(y.sum())})")
        print(" ML riêng           ", metrics(y, ml))
        print(" Luật cốt lõi riêng ", metrics(y, core))
        print(" ĐANG CHẠY ML|luật  ", metrics(y, system))
        print(f" luật nâng mức: {int(override.sum())} | cảnh báo chỉ ML: {int(ml_only.sum())}, "
              f"trong đó hỏng thật: {int(y[ml_only].sum())}")
        for label, band in (("INSPECT", p >= alert_t), ("WATCH", (p >= watch_t) & (p < alert_t))):
            if band.any():
                print(f" {label:7s}: hiển thị TB {100 * p[band].mean():.0f}% | tỉ lệ hỏng thực {100 * y[band].mean():.0f}%"
                      f" (n={int(band.sum())})")


if __name__ == "__main__":
    main()
