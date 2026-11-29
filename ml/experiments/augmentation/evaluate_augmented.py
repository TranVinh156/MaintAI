"""Đánh giá ML và hybrid trên dữ liệu sinh kiểu AI4I: độ giống thật, theo bản ghi, theo đời dao.

Chạy trong ml/ bằng môi trường của requirements-test.lock:
  python experiments/augmentation/evaluate_augmented.py synth.csv out.json
"""

import json
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, ".")
sys.stdout.reconfigure(encoding="utf-8")
from src import config, hybrid  # noqa: E402
from src.data import engineer_features, load_split  # noqa: E402
from src.drift import psi  # noqa: E402
from src.evaluate import bootstrap_ci  # noqa: E402
from src.policy import load_policy  # noqa: E402
from src.predict import _load  # noqa: E402

syn = pd.read_csv(sys.argv[1])
out_path = sys.argv[2]
splits, _ = load_split()
real = pd.concat([splits.train, splits.val, splits.test])
model = _load(None)[1]
policy, cfg = load_policy(), hybrid.load()
t = policy["thresholds"]
out = {}

# ---------- 1. Dữ liệu sinh có giống AI4I không
feats = list(config.VALID_RANGES)
out["realism"] = {
    "psi_vs_ai4i_train": {f: round(psi(splits.train[f], syn[f]), 4) for f in feats},
    "type_share": syn["Type"].value_counts(normalize=True).round(3).to_dict(),
    "failures_per_10k": {
        m: round(float(syn[m].sum() / len(syn) * 1e4), 1) for m in ["Machine failure", "TWF", "HDF", "PWF", "OSF", "RNF"]
    },
    "ai4i_failures_per_10k": {m: int(real[m].sum()) for m in ["Machine failure", "TWF", "HDF", "PWF", "OSF", "RNF"]},
}
risk = model.predict_proba(engineer_features(syn))[:, 1]
real_test_risk = model.predict_proba(engineer_features(splits.test))[:, 1]
out["realism"]["risk_psi_vs_ai4i_test"] = round(psi(real_test_risk, risk), 4)

# ---------- 2. Theo bản ghi: ML và hybrid
y = syn["Machine failure"].values == 1
ml_lv = np.where(risk >= t["alert"], "INSPECT", np.where(risk >= t["watch"], "WATCH", "NORMAL"))
hy = hybrid.decide_frame(syn, risk, policy, cfg)
hy_lv = hy["alert_level"].values


def record_block(lv):
    insp, any_ = lv == "INSPECT", np.isin(lv, ("INSPECT", "WATCH"))
    tp = int((insp & y).sum())
    ci = bootstrap_ci(y.astype(int), insp.astype(int), n_boot=300)
    by_mode = {
        m: round(float((insp & (syn[m].values == 1) & y).sum() / max(((syn[m].values == 1) & y).sum(), 1)), 4)
        for m in ["TWF", "HDF", "PWF", "OSF"]
    }
    return {
        "recall_inspect": round(tp / y.sum(), 4),
        "precision_inspect": round(tp / max(insp.sum(), 1), 4),
        "recall_ci": [round(x, 4) for x in ci["recall"]],
        "precision_ci": [round(x, 4) for x in ci["precision"]],
        "recall_inspect_or_watch": round(float((any_ & y).sum() / y.sum()), 4),
        "watch_rate": round(float((lv == "WATCH").mean()), 4),
        "recall_inspect_by_mode": by_mode,
    }


out["records"] = {
    "n": len(syn),
    "failures": int(y.sum()),
    "ml": record_block(ml_lv),
    "hybrid": record_block(hy_lv),
    "hybrid_sources": hy["alert_source"].value_counts().to_dict(),
}

# ---------- 3. Theo đời dao
syn = syn.assign(ml=ml_lv, hy=hy_lv, src=hy["alert_source"].values)
lives = []
for tid, g in syn.groupby("tool_id", sort=False):
    failed = bool(g["TWF"].iloc[-1] == 1)
    last = g.index[-1]
    win = g[(g["Tool wear [min]"] >= 200) & (g.index < last)]  # các lần gia công trong cửa sổ, trước lần cuối
    rec = {"tool_id": int(tid), "failed": failed, "rows": len(g), "window_rows": len(win)}
    for k in ("ml", "hy"):
        early = win[np.isin(win[k], ("WATCH", "INSPECT"))]
        rec[f"{k}_early"] = len(early) > 0
        rec[f"{k}_lead_min"] = int(g["Tool wear [min]"].iloc[-1] - early["Tool wear [min]"].iloc[0]) if len(early) else 0
        rec[f"{k}_at_end"] = g.loc[last, k] in ("WATCH", "INSPECT")
        rec[f"{k}_watch_rows"] = int((g[k] == "WATCH").sum())
        rec[f"{k}_inspect_rows"] = int((g[k] == "INSPECT").sum())
    lives.append(rec)
L = pd.DataFrame(lives)
F = L[L["failed"]]


def life_block(k):
    caught = F[f"{k}_early"] | F[f"{k}_at_end"]
    return {
        "twf_lives": len(F),
        "warned_before_failure": round(float(F[f"{k}_early"].mean()), 4),
        "warned_at_or_before_failure": round(float(caught.mean()), 4),
        "median_lead_wear_min": float(F.loc[F[f"{k}_early"], f"{k}_lead_min"].median()) if F[f"{k}_early"].any() else 0.0,
        "watch_rows_per_tool_life": round(float(L[f"{k}_watch_rows"].mean()), 2),
        "inspect_rows_per_tool_life": round(float(L[f"{k}_inspect_rows"].mean()), 2),
        "tool_lives_with_any_watch": round(float((L[f"{k}_watch_rows"] > 0).mean()), 4),
    }


out["tool_lives"] = {
    "n_lives": len(L),
    "mean_rows_per_life": round(float(L["rows"].mean()), 1),
    "ml": life_block("ml"),
    "hybrid": life_block("hy"),
}
print(json.dumps(out, indent=1, ensure_ascii=False))
json.dump(out, open(out_path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
