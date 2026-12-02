"""So Gradient Boosting (đang dùng) với Random Forest, và sàng lọc ứng viên mới bằng CV trên train+val.

Phần A dùng tập test (chỉ báo cáo, giống evaluate.py). Phần B KHÔNG chạm tập test.
Chạy trong ml/:  python experiments/model_comparison/compare_models.py out.json
"""

import io
import json
import sys
import time

import joblib
import numpy as np
import pandas as pd
from scipy.stats import binomtest
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.metrics import average_precision_score, brier_score_loss, precision_recall_curve
from sklearn.model_selection import StratifiedKFold
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, ".")
sys.stdout.reconfigure(encoding="utf-8")
from src import config  # noqa: E402
from src.data import engineer_features, load_split  # noqa: E402
from src.predict import _load  # noqa: E402
from src.train import MODELS, choose_threshold, fit_with_class_weights  # noqa: E402

out = {}
splits, _ = load_split()
Xtr, ytr = engineer_features(splits.train), splits.train[config.TARGET].values
Xva, yva = engineer_features(splits.val), splits.val[config.TARGET].values
Xte, yte = engineer_features(splits.test), splits.test[config.TARGET].values


def ece(y, p, bins=10):
    edges = np.linspace(0, 1, bins + 1)
    idx = np.clip(np.digitize(p, edges) - 1, 0, bins - 1)
    return float(sum(abs(y[idx == b].mean() - p[idx == b].mean()) * (idx == b).mean() for b in range(bins) if (idx == b).any()))


# ---------------- A. GB đang dùng vs RF fit lại, cùng quy tắc ngưỡng
_card, gb, _modes = _load(None)
rf = MODELS["random_forest"]().fit(Xtr, ytr)
models = {"gb": gb, "rf": rf}
res, preds = {}, {}
for k, m in models.items():
    pv = m.predict_proba(Xva)[:, 1]
    thr = choose_threshold(yva, pv)["alert"]
    pt = m.predict_proba(Xte)[:, 1]
    t1 = time.perf_counter()
    for _ in range(200):
        m.predict_proba(Xte.iloc[[0]])
    one = (time.perf_counter() - t1) / 200 * 1000
    pred = pt >= thr
    tp, fp, fn = int((pred & (yte == 1)).sum()), int((pred & (yte == 0)).sum()), int((~pred & (yte == 1)).sum())
    preds[k] = pred
    buf = io.BytesIO()
    joblib.dump(m, buf)
    res[k] = {
        "threshold": round(float(thr), 4),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "recall": round(tp / (tp + fn), 4),
        "precision": round(tp / (tp + fp), 4),
        "val_pr_auc": round(float(average_precision_score(yva, pv)), 4),
        "test_pr_auc": round(float(average_precision_score(yte, pt)), 4),
        "brier": round(float(brier_score_loss(yte, pt)), 4),
        "ece": round(ece(yte, pt), 4),
        "ms_one_record": round(one, 2),
        "size_kb": round(buf.tell() / 1024),
    }
out["test"] = res

g, r = preds["gb"], preds["rf"]
pos, neg = yte == 1, yte == 0
a = {
    "differ_total": int((g != r).sum()),
    "failures_gb_only": int((g & ~r & pos).sum()),
    "failures_rf_only": int((r & ~g & pos).sum()),
    "alarms_gb_only": int((g & ~r & neg).sum()),
    "alarms_rf_only": int((r & ~g & neg).sum()),
    "missed_by_both": int((~g & ~r & pos).sum()),
}
out["agreement"] = a
d_pos, d_neg = a["failures_gb_only"] + a["failures_rf_only"], a["alarms_gb_only"] + a["alarms_rf_only"]
out["mcnemar_p"] = {
    "failures": float(binomtest(a["failures_gb_only"], d_pos).pvalue) if d_pos else 1.0,
    "alarms": float(binomtest(a["alarms_gb_only"], d_neg).pvalue) if d_neg else 1.0,
}
rng = np.random.default_rng(0)
dr, dp = [], []
for _ in range(2000):
    i = rng.integers(0, len(yte), len(yte))
    y, gi, ri = yte[i] == 1, g[i], r[i]
    dr.append(((gi & y).sum() - (ri & y).sum()) / y.sum())
    dp.append((gi & y).sum() / max(gi.sum(), 1) - (ri & y).sum() / max(ri.sum(), 1))
out["paired_diff_gb_minus_rf"] = {
    "recall_ci": [round(float(np.percentile(dr, q)), 4) for q in (2.5, 97.5)],
    "precision_ci": [round(float(np.percentile(dp, q)), 4) for q in (2.5, 97.5)],
}

# ---------------- B. Sàng lọc ứng viên: CV 5 fold trên train+val, KHÔNG dùng test
X = pd.concat([Xtr, Xva]).reset_index(drop=True)
y = np.concatenate([ytr, yva])
cands = {
    "gradient_boosting": ("gb", None),
    "random_forest": ("rf", None),
    "hist_gradient_boosting": ("plain", lambda: HistGradientBoostingClassifier(class_weight="balanced", random_state=42)),
    "extra_trees": (
        "plain",
        lambda: ExtraTreesClassifier(n_estimators=400, class_weight="balanced", min_samples_leaf=2, random_state=42, n_jobs=-1),
    ),
    "mlp": (
        "plain",
        lambda: Pipeline(
            [
                ("s", StandardScaler()),
                ("m", MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=600, early_stopping=True, random_state=42)),
            ]
        ),
    ),
}


def precision_at_recall(y, p, target=0.85):
    pr, rc, _ = precision_recall_curve(y, p)
    ok = rc >= target
    return float(pr[ok].max()) if ok.any() else 0.0


cv = {}
for name, (kind, factory) in cands.items():
    oof = np.zeros(len(y))
    fold_ap = []
    for tr, va in StratifiedKFold(5, shuffle=True, random_state=7).split(X, y):
        if kind == "gb":
            m = fit_with_class_weights(MODELS["gradient_boosting"], X.iloc[tr], y[tr])
        elif kind == "rf":
            m = MODELS["random_forest"]().fit(X.iloc[tr], y[tr])
        else:
            m = factory().fit(X.iloc[tr], y[tr])
        oof[va] = m.predict_proba(X.iloc[va])[:, 1]
        fold_ap.append(average_precision_score(y[va], oof[va]))
    cv[name] = {
        "pr_auc_mean": round(float(np.mean(fold_ap)), 4),
        "pr_auc_sd": round(float(np.std(fold_ap)), 4),
        "precision_at_recall_085": round(precision_at_recall(y, oof), 4),
    }
    print(name, cv[name], flush=True)
out["cv_train_val"] = cv
json.dump(out, open(sys.argv[1], "w", encoding="utf-8"), indent=2, ensure_ascii=False)
