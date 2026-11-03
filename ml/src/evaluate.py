"""Đánh giá trên TEST set (chạy MỘT lần sau khi chốt mô hình + ngưỡng trên validation).

Xuất reports/evaluation.json + figures vào reports/, in bảng so sánh:
- ML (mô hình đã chọn, ngưỡng từ validation) vs rule-based baseline
- Recall, Precision, F1, PR-AUC, FNR, confusion matrix, false alarm / 1.000 bản ghi
- Slice theo loại hỏng hóc (TWF/HDF/PWF/OSF/RNF-thuần) và theo Type máy (L/M/H)
- Extension loại hỏng hóc: per-mode metrics + top-2 đúng trên cảnh báo đúng
"""
import json

import joblib
import numpy as np
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    precision_recall_curve,
    precision_recall_fscore_support,
    roc_auc_score,
)

from . import config
from .data import engineer_features, load_split
from .rules import rule_alert

BIN = np.linspace(0, 1, 11)


def binary_metrics(y, pred, score=None):
    precision, recall, f1, _ = precision_recall_fscore_support(
        y, pred, average="binary", zero_division=0
    )
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    out = {
        "recall": float(recall),
        "precision": float(precision),
        "f1": float(f1),
        "fnr": float(fn / max(tp + fn, 1)),
        "confusion": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "n_records": int(len(y)),
        "n_failures": int(y.sum()),
        "alerts": int(pred.sum()),
        "alert_rate": float(pred.mean()),
        "false_alarm_per_1000": float(fp / len(y) * 1000),
        "false_alarm_per_shift": float(fp / len(y) * config.ROWS_PER_SHIFT),
    }
    if score is not None:
        out["pr_auc"] = float(average_precision_score(y, score))
        out["roc_auc"] = float(roc_auc_score(y, score))
        out["brier"] = float(np.mean((score - y) ** 2))
        # Expected Calibration Error, 10 bins
        ece = 0.0
        for lo, hi in zip(BIN[:-1], BIN[1:]):
            m = (score >= lo) & (score < hi) if hi < 1 else (score >= lo) & (score <= 1)
            if m.sum() > 0:
                ece += m.mean() * abs(y[m].mean() - score[m].mean())
        out["ece"] = float(ece)
    return out


def failure_mode_slices(df, pred):
    """Recall theo từng loại hỏng hóc (1 bản ghi có thể thuộc nhiều loại)."""
    y = df[config.TARGET].values
    slices = {}
    for mode in config.FAILURE_MODES:
        m = df[mode].values == 1
        if m.sum() == 0:
            continue
        slices[mode] = {
            "n": int(m.sum()),
            "recall": float(pred[m & (y == 1)].mean()),
        }
    pure_rnf = (y == 1) & (df[config.FAILURE_MODES].values.sum(axis=1) == 0)
    slices["RNF_or_unlabeled"] = {
        "n": int(pure_rnf.sum()),
        "recall": float(pred[pure_rnf].mean()) if pure_rnf.sum() else None,
    }
    known = (y == 1) & ~pure_rnf
    slices["all_known_modes"] = {"n": int(known.sum()), "recall": float(pred[known].mean())}
    return slices


def type_slices(df, pred):
    y = df[config.TARGET].values
    out = {}
    for t in ["L", "M", "H"]:
        m = (df["Type"].values == t) & (y == 1)
        if m.sum() == 0:
            out[t] = {"failures": 0, "recall": None}
            continue
        out[t] = {
            "failures": int(m.sum()),
            "recall": float(pred[m].mean()),
        }
    return out


def threshold_sweep(y_val, p_val):
    rows = []
    for t in np.arange(0.02, 0.61, 0.02):
        pred = (p_val >= t).astype(int)
        tp = int(((pred == 1) & (y_val == 1)).sum())
        fp = int(((pred == 1) & (y_val == 0)).sum())
        fn = int(((pred == 0) & (y_val == 1)).sum())
        rows.append({
            "threshold": round(float(t), 2),
            "recall": round(tp / max(tp + fn, 1), 3),
            "precision": round(tp / max(tp + fp, 1), 3),
            "fp_per_1000": round(fp / len(y_val) * 1000, 2),
        })
    return rows


def failure_type_eval(test_df, mode_models):
    X = engineer_features(test_df)
    scores = np.column_stack([
        mode_models[mode].predict_proba(X)[:, 1] for mode in config.FAILURE_MODES
    ])
    y = test_df[config.TARGET].values
    per_mode = {}
    for i, mode in enumerate(config.FAILURE_MODES):
        m = test_df[mode].values == 1
        pred_mode = (scores[:, i] >= 0.5).astype(int)
        if m.sum():
            _, prec, rec, _ = precision_recall_fscore_support(
                m.astype(int), pred_mode, average="binary", zero_division=0
            )
            per_mode[mode] = {
                "n": int(m.sum()),
                "recall": float(rec),
                "precision": float(prec),
                "pr_auc": float(average_precision_score(m.astype(int), scores[:, i])),
            }
    # top-2: trên các cảnh báo ĐÚNG có loại lỗi đã biết, top-2 mode score chứa loại thật
    alerted_known = (y == 1) & (test_df[config.FAILURE_MODES].values.sum(axis=1) > 0)
    # ghép với binary alert ở caller; ở đây tính trên TẤT CẢ failure có loại
    top2_hits = 0
    top1_hits = 0
    n_diag = int(alerted_known.sum())
    for idx in np.where(alerted_known)[0]:
        true_modes = [j for j, mode in enumerate(config.FAILURE_MODES) if test_df[mode].iloc[idx] == 1]
        order = np.argsort(-scores[idx])
        top1_hits += int(order[0] in true_modes)
        top2_hits += int(bool(set(order[:2]) & set(true_modes)))
    return {
        "per_mode": per_mode,
        "n_known_failures": n_diag,
        "top1_accuracy": round(top1_hits / max(n_diag, 1), 3),
        "top2_accuracy": round(top2_hits / max(n_diag, 1), 3),
    }


def _save_figures(p_test, y_test, pred_test, threshold, sweep, test, path_prefix):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from sklearn.metrics import confusion_matrix, precision_score, recall_score

    # 1. PR curve (ML) + operating points của ML và rule baseline
    prec, rec, _ = precision_recall_curve(y_test, p_test)
    fig, ax = plt.subplots(figsize=(6.5, 4.8))
    ax.plot(rec, prec, label="ML Gradient Boosting (test)")
    ax.scatter(
        [recall_score(y_test, pred_test)],
        [precision_score(y_test, pred_test, zero_division=0)],
        marker="o", color="tab:blue", zorder=5,
        label=f"ML @ ngưỡng {threshold:.4f}",
    )
    rules = rule_alert(test)
    for name, col, marker in [("Rule full", "alert", "s"), ("Rule core", "core", "^")]:
        pr = rules[col].values
        ax.scatter(
            [recall_score(y_test, pr)],
            [precision_score(y_test, pr, zero_division=0)],
            marker=marker, zorder=5, label=name,
        )
    ax.set_xlabel("Recall (Failure)")
    ax.set_ylabel("Precision (Failure)")
    ax.set_title("Precision-Recall trên test set: ML vs rule baseline")
    ax.legend(loc="lower left")
    ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(f"{path_prefix}/pr_curve.png", dpi=150)
    plt.close(fig)

    # 2. Threshold sweep trên validation
    fig, ax = plt.subplots(figsize=(6.5, 4.8))
    ts = [r["threshold"] for r in sweep]
    ax.plot(ts, [r["recall"] for r in sweep], label="Recall", color="tab:blue")
    ax.plot(ts, [r["precision"] for r in sweep], label="Precision", color="tab:orange")
    ax.plot(ts, [r["fp_per_1000"] for r in sweep], label="FP / 1000 bản ghi", color="tab:red")
    ax.axvline(threshold, color="gray", linestyle="--", linewidth=1,
               label=f"Ngưỡng chọn ({threshold:.4f})")
    ax.axhline(0.85, color="tab:blue", linestyle=":", linewidth=1)
    ax.set_xlabel("Ngưỡng risk score (validation)")
    ax.set_title("Ảnh hưởng của ngưỡng tới recall/precision/false alarm")
    ax.legend()
    ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(f"{path_prefix}/threshold_sweep.png", dpi=150)
    plt.close(fig)

    # 3. Confusion matrix
    cm = confusion_matrix(y_test, pred_test, labels=[0, 1])
    fig, ax = plt.subplots(figsize=(4.6, 3.9))
    ax.imshow(cm, cmap="Blues")
    for i in range(2):
        for j in range(2):
            ax.text(j, i, str(cm[i, j]), ha="center", va="center",
                    color="white" if cm[i, j] > cm.max() / 2 else "black", fontsize=14)
    ax.set_xticks([0, 1], ["Dự đoán Normal", "Dự đoán Failure"])
    ax.set_yticks([0, 1], ["Thực tế Normal", "Thực tế Failure"])
    ax.set_title(f"Confusion matrix (test, n={len(y_test)})")
    fig.tight_layout()
    fig.savefig(f"{path_prefix}/confusion_matrix.png", dpi=150)
    plt.close(fig)


def run(models_dir=config.MODELS_DIR, reports_dir=config.REPORTS_DIR):
    reports_dir.mkdir(parents=True, exist_ok=True)
    splits, stats = load_split()
    card = json.loads((models_dir / "model_card.json").read_text(encoding="utf-8"))
    policy = json.loads((models_dir / "policy.json").read_text(encoding="utf-8"))
    model = joblib.load(models_dir / "binary_model.joblib")
    mode_models = joblib.load(models_dir / "failure_type_models.joblib")
    t_alert = policy["thresholds"]["alert"]

    test, val = splits.test, splits.val
    X_test = engineer_features(test)
    y_test = test[config.TARGET].values

    p_test = model.predict_proba(X_test)[:, 1]
    pred_test = (p_test >= t_alert).astype(int)

    rules_test = rule_alert(test)
    ml_m = binary_metrics(y_test, pred_test, p_test)
    rule_all_m = binary_metrics(y_test, rules_test["alert"].values)
    rule_core_m = binary_metrics(y_test, rules_test["core"].values)

    X_val = engineer_features(val)
    p_val = model.predict_proba(X_val)[:, 1]
    y_val = val[config.TARGET].values
    sweep = threshold_sweep(y_val, p_val)

    ftype = failure_type_eval(test, mode_models)
    # top-2 chỉ tính trên các cảnh báo ĐÚNG của binary model
    y = y_test
    alerted_known = (
        (y == 1)
        & (pred_test == 1)
        & (test[config.FAILURE_MODES].values.sum(axis=1) > 0)
    )
    scores = np.column_stack([
        mode_models[mode].predict_proba(X_test)[:, 1] for mode in config.FAILURE_MODES
    ])
    top2_hits = top1_hits = 0
    for idx in np.where(alerted_known)[0]:
        true_modes = [j for j, mode in enumerate(config.FAILURE_MODES) if test[mode].iloc[idx] == 1]
        order = np.argsort(-scores[idx])
        top1_hits += int(order[0] in true_modes)
        top2_hits += int(bool(set(order[:2]) & set(true_modes)))
    ftype["on_correct_alerts"] = {
        "n": int(alerted_known.sum()),
        "top1_accuracy": round(top1_hits / max(alerted_known.sum(), 1), 3),
        "top2_accuracy": round(top2_hits / max(alerted_known.sum(), 1), 3),
    }

    result = {
        "model_version": card["model_version"],
        "policy_version": policy["policy_version"],
        "selected_model": card["selected_model"],
        "alert_threshold": t_alert,
        "watch_threshold": policy["thresholds"]["watch"],
        "validation": {
            "pr_auc_by_model": card["candidate_val_pr_auc"],
            "recall_at_alert": card["validation_metrics"]["recall_at_alert"],
            "precision_at_alert": card["validation_metrics"]["precision_at_alert"],
            "threshold_sweep": sweep,
        },
        "test": {
            "ml": ml_m,
            "rule_baseline_full": rule_all_m,
            "rule_baseline_core": rule_core_m,
            "slices_failure_mode_ml": failure_mode_slices(test, pred_test),
            "slices_failure_mode_rule_full": failure_mode_slices(test, rules_test["alert"].values),
            "slices_type_ml": type_slices(test, pred_test),
        },
        "failure_type_extension": ftype,
        "assumption_false_alarm_per_shift": {
            "rows_per_shift": config.ROWS_PER_SHIFT,
            "note": "1 ca = 8h x 30 may x 1 ban ghi/phut; bao gom dedup can khau hysteresis o tang canh bao",
        },
        "targets": {
            "recall_failure": 0.85,
            "precision_failure": 0.50,
            "source": "CHỦ ĐỀ 3 - Failure detection",
        },
    }

    with open(reports_dir / "evaluation.json", "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False, default=str)

    _save_figures(p_test, y_test, pred_test, t_alert, sweep, test, reports_dir)

    print("=== TEST SET ===")
    for name, m in [
        (f"ML ({card['selected_model']})", ml_m),
        ("Rule full", rule_all_m),
        ("Rule core", rule_core_m),
    ]:
        print(f"{name:10s} recall={m['recall']:.3f} precision={m['precision']:.3f} "
              f"f1={m['f1']:.3f} fnr={m['fnr']:.3f} fp/1000={m['false_alarm_per_1000']:.2f} "
              f"fp/ca={m['false_alarm_per_shift']:.1f}")
    print(f"ML PR-AUC={ml_m['pr_auc']:.3f} ROC-AUC={ml_m['roc_auc']:.3f} "
          f"Brier={ml_m['brier']:.3f} ECE={ml_m['ece']:.3f}")
    print("\nSlice loại lỗi (ML):", json.dumps(result["test"]["slices_failure_mode_ml"], indent=2))
    print("Slice Type (ML):", json.dumps(result["test"]["slices_type_ml"], indent=2))
    print("\nExtension loại lỗi:", json.dumps(ftype, indent=2))
    return result


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")  # console Windows mặc định không in được tiếng Việt
    run()
