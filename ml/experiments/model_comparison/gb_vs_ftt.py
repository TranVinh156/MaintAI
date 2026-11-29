"""So sánh ghép cặp Gradient Boosting (đang dùng) với FT-Transformer trên cùng tập test.

FT-Transformer: train 5 seed trên train (dừng sớm trên 15% tách từ train), chọn seed có PR-AUC cao nhất trên
validation, ngưỡng chọn trên validation theo quy tắc của train.py. Test chỉ dùng để báo cáo.
Chạy trong ml/, cần thêm experiments/requirements-dl.txt:
  python experiments/model_comparison/gb_vs_ftt.py out.json
"""

import io
import json
import sys
import time

import joblib
import numpy as np
import torch
from scipy.stats import binomtest
from sklearn.metrics import average_precision_score, brier_score_loss

sys.path.insert(0, ".")
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))  # dl_compare.py cùng thư mục
sys.stdout.reconfigure(encoding="utf-8")
from dl_compare import ece, fit, predict  # noqa: E402
from src import config  # noqa: E402
from src.data import engineer_features, load_split  # noqa: E402
from src.predict import _load  # noqa: E402
from src.train import choose_threshold  # noqa: E402

out_path = sys.argv[1]
s, _ = load_split()
Xtr, ytr = engineer_features(s.train), s.train[config.TARGET].values
Xva, yva = engineer_features(s.val), s.val[config.TARGET].values
Xte, yte = engineer_features(s.test), s.test[config.TARGET].values
pos, neg = yte == 1, yte == 0

# ---- FT-Transformer: 5 seed, chọn theo validation
runs = []
for seed in range(200, 205):
    m, sc, ep, t = fit("ftt", Xtr.values, ytr, seed=seed)
    pv = predict(m, sc, Xva.values)
    runs.append(
        {
            "seed": seed,
            "val_pr_auc": float(average_precision_score(yva, pv)),
            "epochs": ep,
            "seconds": round(t, 1),
            "m": m,
            "sc": sc,
        }
    )
    print("seed", seed, round(runs[-1]["val_pr_auc"], 4), ep, round(t, 1), flush=True)
best = max(runs, key=lambda r: r["val_pr_auc"])
ftt, sc = best["m"], best["sc"]

gb = _load(None)[1]
models = {
    "gb": (lambda X: gb.predict_proba(X)[:, 1]),
    "ftt": (lambda X: predict(ftt, sc, X.values)),
}
res, preds, scores = {}, {}, {}
for k, f in models.items():
    pv, pt = f(Xva), f(Xte)
    thr = choose_threshold(yva, pv)["alert"]
    pred = pt >= thr
    worn = s.val.copy()
    worn["Tool wear [min]"] = np.minimum(worn["Tool wear [min]"] + 10, 260)
    dirv = float((f(engineer_features(worn)) < pv - 0.05).mean())
    one = Xte.iloc[[0]]
    t1 = time.perf_counter()
    for _ in range(200):
        f(one)
    tp, fp, fn = int((pred & pos).sum()), int((pred & neg).sum()), int((~pred & pos).sum())
    preds[k], scores[k] = pred, pt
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
        "directional_violation": round(dirv, 4),
        "ms_one_record": round((time.perf_counter() - t1) / 200 * 1000, 2),
    }
buf = io.BytesIO()
joblib.dump(gb, buf)
res["gb"]["size_kb"] = round(buf.tell() / 1024)
buf = io.BytesIO()
torch.save(ftt.state_dict(), buf)
res["ftt"]["size_kb"] = round(buf.tell() / 1024)
res["ftt"]["params"] = int(sum(p.numel() for p in ftt.parameters()))
res["ftt"]["chosen_seed"] = best["seed"]

g, f_ = preds["gb"], preds["ftt"]
agree = {
    "differ_total": int((g != f_).sum()),
    "failures_gb_only": int((g & ~f_ & pos).sum()),
    "failures_ftt_only": int((f_ & ~g & pos).sum()),
    "alarms_gb_only": int((g & ~f_ & neg).sum()),
    "alarms_ftt_only": int((f_ & ~g & neg).sum()),
    "missed_by_both": int((~g & ~f_ & pos).sum()),
    "alarms_both": int((g & f_ & neg).sum()),
}
d_pos = agree["failures_gb_only"] + agree["failures_ftt_only"]
d_neg = agree["alarms_gb_only"] + agree["alarms_ftt_only"]
mcn = {
    "failures": float(binomtest(agree["failures_gb_only"], d_pos).pvalue) if d_pos else 1.0,
    "alarms": float(binomtest(agree["alarms_gb_only"], d_neg).pvalue) if d_neg else 1.0,
}
rng = np.random.default_rng(0)
dr, dp = [], []
for _ in range(2000):
    i = rng.integers(0, len(yte), len(yte))
    y, gi, fi = pos[i], g[i], f_[i]
    dr.append(((gi & y).sum() - (fi & y).sum()) / y.sum())
    dp.append((gi & y).sum() / max(gi.sum(), 1) - (fi & y).sum() / max(fi.sum(), 1))
diff = {
    "recall_ci": [round(float(np.percentile(dr, q)), 4) for q in (2.5, 97.5)],
    "precision_ci": [round(float(np.percentile(dp, q)), 4) for q in (2.5, 97.5)],
}
modes = {
    m: {
        "n": int(((s.test[m].values == 1) & pos).sum()),
        "gb": int((g & (s.test[m].values == 1) & pos).sum()),
        "ftt": int((f_ & (s.test[m].values == 1) & pos).sum()),
    }
    for m in ["TWF", "HDF", "PWF", "OSF"]
}
types = {
    t: {
        "n": int(((s.test["Type"].values == t) & pos).sum()),
        "gb": int((g & (s.test["Type"].values == t) & pos).sum()),
        "ftt": int((f_ & (s.test["Type"].values == t) & pos).sum()),
    }
    for t in ["L", "M", "H"]
}
corr = float(np.corrcoef(scores["gb"], scores["ftt"])[0, 1])
out = {
    "seeds": [{k: v for k, v in r.items() if k not in ("m", "sc")} for r in runs],
    "test": res,
    "agreement": agree,
    "mcnemar_p": mcn,
    "paired_diff_gb_minus_ftt": diff,
    "slices_mode": modes,
    "slices_type": types,
    "score_corr": round(corr, 4),
}
print(json.dumps(out, indent=1, ensure_ascii=False))
json.dump(out, open(out_path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
