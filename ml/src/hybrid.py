"""Quyết định hybrid luật và ML: luật vật lý làm lưới an toàn cho mô hình.

Bảng quyết định cho một bản ghi hợp lệ, theo thứ tự ưu tiên:

  1. điểm ML ≥ ngưỡng alert                          -> INSPECT, nguồn ML
  2. luật lõi HDF, PWF hoặc OSF kích hoạt              -> INSPECT, nguồn RULE
  3. điểm ML ≥ ngưỡng watch                          -> WATCH,   nguồn ML
  4. dao trong cửa sổ mòn TWF và điểm ML ≥ cổng TWF  -> WATCH,   nguồn RULE_TWF
  5. còn lại                                         -> NORMAL,  nguồn ML
Bản ghi vi phạm data contract                         -> UNRELIABLE, nguồn DATA

Vì sao TWF chỉ lên WATCH: thêm cửa sổ mòn dao vào INSPECT làm Precision trên test rơi xuống 0,29 đến 0,37,
dưới mục tiêu 0,50 của đề. Ngoài đời, cửa sổ này là lịch thay dao, nên nhắc ở mức WATCH là đủ.

Cổng TWF chọn trên validation: cổng cao nhất trong lưới mà Recall ở mức INSPECT hoặc WATCH không thấp hơn khi
không có cổng. Cổng giúp bớt WATCH ở các bản ghi điểm rất thấp mà không mất ca hỏng nào trên validation.

Cấu hình nằm trong hybrid.json cạnh mô hình, có hybrid_version riêng; policy.json không đổi.
Chạy:  cd ml && python -m src.hybrid      chọn cổng trên validation và ghi hybrid.json cho phiên bản đang dùng
"""
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import config
from .rules import rule_alert

HYBRID_FILE = "hybrid.json"
HYBRID_RULE = ("INSPECT: p>=alert or core(HDF|PWF|OSF); WATCH: p>=watch or (TWF window and p>=twf_min_risk); "
               "NORMAL otherwise; invalid record: UNRELIABLE")
TWF_GATES = (0.0, 0.01, 0.02, 0.05, 0.1, 0.2)
LEVELS = ("NORMAL", "WATCH", "INSPECT")


def hybrid_version_from(cfg: dict, policy_version: str) -> str:
    h = hashlib.sha256(json.dumps({
        "rule": HYBRID_RULE, "rules_params": config.RULES, "policy_version": policy_version,
        "core_inspect": cfg["core_inspect"], "twf_watch": cfg["twf_watch"], "twf_min_risk": round(cfg["twf_min_risk"], 10),
    }, sort_keys=True, default=str).encode())
    return f"maintai-hybrid-{h.hexdigest()[:8]}"


def default_config() -> dict:
    """Khi phiên bản mô hình chưa có hybrid.json: chỉ luật lõi, không có tầng TWF."""
    return {"hybrid_version": None, "core_inspect": True, "twf_watch": False, "twf_min_risk": 1.0}


# ---------------------------------------------------------------- quyết định

def decide(risk, flags: dict | None, policy: dict, cfg: dict) -> dict:
    """Mức cảnh báo cho một bản ghi. risk None nghĩa là bản ghi không hợp lệ."""
    hits = [k.upper() for k in ("hdf", "pwf", "osf", "twf") if flags and flags.get(k)]
    out = {"policy_version": policy["policy_version"], "hybrid_version": cfg.get("hybrid_version"), "rule_hits": hits}
    if risk is None or (isinstance(risk, float) and np.isnan(risk)):
        return {**out, "alert_level": "UNRELIABLE", "alert_source": "DATA"}
    t = policy["thresholds"]
    if risk >= t["alert"]:
        level, source = "INSPECT", "ML"
    elif cfg["core_inspect"] and flags["core"]:
        level, source = "INSPECT", "RULE"
    elif risk >= t["watch"]:
        level, source = "WATCH", "ML"
    elif cfg["twf_watch"] and flags["twf"] and risk >= cfg["twf_min_risk"]:
        level, source = "WATCH", "RULE_TWF"
    else:
        level, source = "NORMAL", "ML"
    return {**out, "alert_level": level, "alert_source": source}


def decide_frame(df: pd.DataFrame, risk, policy: dict, cfg: dict) -> pd.DataFrame:
    """Cùng bảng quyết định như decide(), cho nhiều bản ghi hợp lệ cùng lúc; dùng khi đánh giá."""
    risk = np.asarray(risk, float)
    r = rule_alert(df)
    core, twf = r["core"].values.astype(bool), r["twf"].values.astype(bool)
    t = policy["thresholds"]
    ml_inspect, ml_watch = risk >= t["alert"], risk >= t["watch"]
    rule_inspect = cfg["core_inspect"] & core & ~ml_inspect
    inspect = ml_inspect | rule_inspect
    watch_ml = ml_watch & ~inspect
    watch_twf = cfg["twf_watch"] & twf & (risk >= cfg["twf_min_risk"]) & ~inspect & ~watch_ml
    level = np.where(inspect, "INSPECT", np.where(watch_ml | watch_twf, "WATCH", "NORMAL"))
    source = np.where(rule_inspect, "RULE", np.where(watch_twf, "RULE_TWF", "ML"))
    return pd.DataFrame({"alert_level": level, "alert_source": source}, index=df.index)


# ---------------------------------------------------------------- chọn cổng TWF và artifact

def _recall_inspect_or_watch(df, risk, policy, cfg) -> float:
    y = df[config.TARGET].values == 1
    lv = decide_frame(df, risk, policy, cfg)["alert_level"].values
    return float((np.isin(lv, ("INSPECT", "WATCH")) & y).sum() / max(y.sum(), 1))


def fit(val_df: pd.DataFrame, risk_val, policy: dict, model_version: str) -> dict:
    """Chọn cổng TWF trên validation và dựng nội dung hybrid.json."""
    gates = [g for g in TWF_GATES if g < policy["thresholds"]["watch"]]
    base = {"core_inspect": True, "twf_watch": True}
    rows = []
    for g in gates:
        cfg = {**base, "twf_min_risk": g}
        lv = decide_frame(val_df, risk_val, policy, cfg)
        recall = _recall_inspect_or_watch(val_df, risk_val, policy, cfg)
        rows.append({"twf_min_risk": g, "recall_inspect_or_watch": round(recall, 4),
                     "watch_rule_twf": int((lv["alert_source"] == "RULE_TWF").sum())})
    best_recall = rows[0]["recall_inspect_or_watch"]
    chosen = max(r["twf_min_risk"] for r in rows if r["recall_inspect_or_watch"] >= best_recall)
    cfg = {**base, "twf_min_risk": float(chosen)}
    y = val_df[config.TARGET].values == 1
    lv = decide_frame(val_df, risk_val, policy, cfg)
    insp = lv["alert_level"].values == "INSPECT"
    cfg.update({
        "hybrid_version": hybrid_version_from(cfg, policy["policy_version"]),
        "rule": HYBRID_RULE,
        "derived_from": {
            "model_version": model_version, "policy_version": policy["policy_version"],
            "gate_rule": "cổng cao nhất giữ nguyên Recall ở mức INSPECT hoặc WATCH so với không có cổng, trên validation",
            "gates": rows,
            "val_recall_inspect": round(float((insp & y).sum() / max(y.sum(), 1)), 4),
            "val_precision_inspect": round(float((insp & y).sum() / max(insp.sum(), 1)), 4),
            "val_recall_inspect_or_watch": round(_recall_inspect_or_watch(val_df, risk_val, policy, cfg), 4),
        },
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    })
    return cfg


def write(cfg: dict, models_dir: Path) -> Path:
    path = Path(models_dir) / HYBRID_FILE
    path.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return path


def load(models_dir=None) -> dict:
    """hybrid.json của phiên bản đang dùng, hoặc cấu hình mặc định nếu chưa có."""
    if models_dir is None:
        from .predict import active_models_dir
        models_dir = active_models_dir()
    path = Path(models_dir) / HYBRID_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default_config()


# ---------------------------------------------------------------- báo cáo

def report(df: pd.DataFrame, risk, policy: dict, cfg: dict) -> dict:
    """So ML đơn thuần với hybrid trên một tập có nhãn: dùng trong evaluation.json."""
    y = df[config.TARGET].values == 1
    risk = np.asarray(risk, float)
    t = policy["thresholds"]
    ml_lv = np.where(risk >= t["alert"], "INSPECT", np.where(risk >= t["watch"], "WATCH", "NORMAL"))
    hy = decide_frame(df, risk, policy, cfg)
    twf = (df["TWF"].values == 1) & y

    def block(lv):
        insp, any_ = lv == "INSPECT", np.isin(lv, ("INSPECT", "WATCH"))
        tp = int((insp & y).sum())
        return {"recall_inspect": round(tp / max(y.sum(), 1), 4), "precision_inspect": round(tp / max(insp.sum(), 1), 4),
                "false_alarms_inspect": int((insp & ~y).sum()),
                "recall_inspect_or_watch": round(float((any_ & y).sum() / max(y.sum(), 1)), 4),
                "watch_records": int((lv == "WATCH").sum()), "watch_rate": round(float((lv == "WATCH").mean()), 4),
                "twf_caught_inspect_or_watch": int((any_ & twf).sum()), "twf_failures": int(twf.sum())}

    return {"hybrid_version": cfg.get("hybrid_version"), "twf_min_risk": cfg["twf_min_risk"],
            "ml": block(ml_lv), "hybrid": block(hy["alert_level"].values),
            "sources": {k: int(v) for k, v in hy["alert_source"].value_counts().items()}}


# Kịch bản lỗi (Ch. 7, Ch. 18): ML xuống cấp mà không ai biết. Mỗi kịch bản nhận (df, risk, predict_fn) và trả
# (df, risk) sau khi gây lỗi. Kịch bản cuối cho thấy giới hạn: luật dùng chính các cảm biến đó nên lệch theo.
STRESS = {
    "điểm ML giảm 30%, ví dụ hiệu chỉnh lệch sau khi train lại": lambda df, r, f: (df, r * 0.7),
    "điểm ML hỏng, ví dụ nạp nhầm file mô hình": lambda df, r, f: (df, np.random.default_rng(0).uniform(0, 0.3, len(r))),
    "cảm biến tốc độ đọc thấp 5%": lambda df, r, f: (lambda d: (d, f(d)))(
        df.assign(**{"Rotational speed [rpm]": df["Rotational speed [rpm]"] * 0.95})),
}


def stress_report(df: pd.DataFrame, risk, policy: dict, cfg: dict, predict_fn) -> dict:
    """Recall và Precision ở mức INSPECT của ML đơn thuần và của hybrid dưới từng kịch bản lỗi."""
    y = df[config.TARGET].values == 1
    t = policy["thresholds"]
    out = {}
    for name, fn in STRESS.items():
        d, r = fn(df, np.asarray(risk, float), predict_fn)
        ml_insp = r >= t["alert"]
        hy_insp = decide_frame(d, r, policy, cfg)["alert_level"].values == "INSPECT"
        out[name] = {"ml_recall_inspect": round(float((ml_insp & y).sum() / y.sum()), 4),
                     "ml_precision_inspect": round(float((ml_insp & y).sum() / max(ml_insp.sum(), 1)), 4),
                     "hybrid_recall_inspect": round(float((hy_insp & y).sum() / y.sum()), 4),
                     "hybrid_precision_inspect": round(float((hy_insp & y).sum() / max(hy_insp.sum(), 1)), 4)}
    return out


def main(argv=None):
    import argparse
    from .data import engineer_features, load_split
    from .policy import load_policy
    from .predict import _load, active_models_dir
    from .manifest import MANIFEST_FILE
    ap = argparse.ArgumentParser(description="Chọn cổng TWF trên validation và ghi hybrid.json")
    ap.add_argument("--models", type=Path, help="thư mục phiên bản; mặc định phiên bản đang dùng")
    ap.add_argument("--out", type=Path, help="thư mục ghi hybrid.json; bắt buộc khi thư mục phiên bản đã niêm phong")
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    d = a.models or active_models_dir()
    out = a.out or d
    if (out / MANIFEST_FILE).exists():
        # Lần trước lệnh này ghi thẳng vào phiên bản đang chạy (b0f0d488, 29/11): đó là lý do có niêm phong.
        raise SystemExit(f"{out.name} đã niêm phong, không ghi thêm file vào phiên bản. Ghi ra thư mục khác bằng "
                         "--out, hoặc train lại qua src.pipeline để có phiên bản mới mang hybrid.json")
    card, model, _modes = _load(str(d))
    splits, _ = load_split(card["split_protocol"]["seed"])
    risk_val = model.predict_proba(engineer_features(splits.val))[:, 1]
    cfg = fit(splits.val, risk_val, load_policy(d), card["model_version"])
    out.mkdir(parents=True, exist_ok=True)
    print(f"cổng TWF {cfg['twf_min_risk']}, {cfg['hybrid_version']} -> {write(cfg, out)}")


if __name__ == "__main__":
    main()
