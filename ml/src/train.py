"""Huấn luyện mô hình MaintAI: baseline + mô hình chính, chọn ngưỡng trên validation.

Pipeline theo protocol chung:
1. Chia stratified 60/20/20 (seed 42) — xem src/data.py
2. Huấn luyện 3 mô hình trên train: LogisticRegression (baseline đơn giản),
   RandomForest và GradientBoosting (giải pháp nhóm lựa chọn)
3. Chọn mô hình theo PR-AUC trên VALIDATION
4. Chọn ngưỡng cảnh báo trên VALIDATION: ngưỡng CAO NHẤT vẫn đạt
   recall >= 0.85 (SPEC-01) — tối đa hóa precision dưới ràng buộc recall
5. Lưu artifact + model card (phiên bản, ngưỡng, metrics validation)
"""
import hashlib
import json
import time
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from . import config, datasets, hybrid
from .data import engineer_features, load_split
from .policy import build_policy
from .provenance import git_info, libraries

MODELS = {
    "logistic_regression": lambda: Pipeline([
        ("scaler", StandardScaler()),
        ("clf", LogisticRegression(
            class_weight="balanced", max_iter=2000, random_state=config.RANDOM_STATE
        )),
    ]),
    "random_forest": lambda: RandomForestClassifier(
        n_estimators=400,
        class_weight="balanced",
        random_state=config.RANDOM_STATE,
        n_jobs=-1,
    ),
    "gradient_boosting": lambda: GradientBoostingClassifier(
        n_estimators=300,
        learning_rate=0.06,
        max_depth=2,
        random_state=config.RANDOM_STATE,
    ),
}

# Các mô hình không có class_weight -> cân bằng bằng sample_weight
NEEDS_SAMPLE_WEIGHTS = {"gradient_boosting"}


def fit_with_class_weights(model_cls, X_train, y_train):
    """GB không có class_weight -> dùng sample_weight cân bằng lớp."""
    model = model_cls()
    w_pos = (y_train == 0).sum() / max((y_train == 1).sum(), 1)
    sample_weight = np.where(y_train == 1, w_pos, 1.0)
    model.fit(X_train, y_train, sample_weight=sample_weight)
    return model


def train_binary(train_df):
    X = engineer_features(train_df)
    y = train_df[config.TARGET].values
    fitted = {}
    for name, factory in MODELS.items():
        if name in NEEDS_SAMPLE_WEIGHTS:
            fitted[name] = fit_with_class_weights(factory, X, y)
        else:
            model = factory()
            model.fit(X, y)
            fitted[name] = model
    return fitted, list(X.columns)


def select_model(fitted, val_df):
    X_val = engineer_features(val_df)
    y_val = val_df[config.TARGET].values
    scores = {}
    for name, model in fitted.items():
        p = model.predict_proba(X_val)[:, 1]
        scores[name] = float(average_precision_score(y_val, p))
    best = max(scores, key=scores.get)
    return best, scores


def choose_threshold(y_val, p_val, min_recall=config.MIN_VAL_RECALL):
    """Ngưỡng cao nhất trên validation vẫn đạt recall >= min_recall
    (tối đa precision dưới ràng buộc recall — SPEC-01)."""
    precision, recall, thresholds = precision_recall_curve(y_val, p_val)
    ok = np.where(recall[:-1] >= min_recall)[0]
    if len(ok) == 0:
        raise ValueError(f"Không có ngưỡng nào đạt recall >= {min_recall} trên validation")
    i = ok[-1]  # recall giảm dần theo threshold -> chỉ số cuối = ngưỡng cao nhất đạt recall
    return {
        "alert": float(thresholds[i]),
        "val_precision_at_alert": float(precision[i]),
        "val_recall_at_alert": float(recall[i]),
    }


def choose_watch_threshold(y_val, p_val, watch_recall=config.WATCH_VAL_RECALL):
    """Ngưỡng cảnh báo sớm (mức WATCH): recall cao hơn trên validation."""
    precision, recall, thresholds = precision_recall_curve(y_val, p_val)
    ok = np.where(recall[:-1] >= watch_recall)[0]
    if len(ok) == 0:
        return {"watch": float(thresholds[0])}
    return {"watch": float(thresholds[ok[-1]])}


def train_failure_types(train_df, model_name):
    """Extension: 4 bộ phân loại one-vs-rest cho TWF/HDF/PWF/OSF (RNF ngoài phạm vi).

    Dùng cùng họ mô hình đã được chọn cho bài toán binary.
    """
    X = engineer_features(train_df)
    mode_models = {}
    for mode in config.FAILURE_MODES:
        y = train_df[mode].values
        factory = MODELS[model_name]
        if model_name in NEEDS_SAMPLE_WEIGHTS:
            model = fit_with_class_weights(factory, X, y)
        else:
            model = factory()
            model.fit(X, y)
        mode_models[mode] = model
    return mode_models


def _version_hash(data_path, features, model_name, params, split_file_sha=None, seed=config.RANDOM_STATE):
    """Hash phiên bản MÔ HÌNH — không chứa ngưỡng.

    Ngưỡng thuộc policy (src/policy.py) có phiên bản riêng: thay ngưỡng là
    thay policy, không phải thay model.
    Khi chia theo file protocol chung, hash file chia cũng vào phiên bản: cùng tham số
    nhưng chia khác là mô hình khác. Chia ngẫu nhiên mặc định giữ công thức cũ.
    """
    h = hashlib.sha256()
    h.update(data_path.read_bytes())
    fields = {
        "features": features,
        "model": model_name,
        "params": params,
        "seed": seed,
    }
    if split_file_sha:
        fields["split_file_sha256"] = split_file_sha
    payload = json.dumps(fields, sort_keys=True)
    h.update(payload.encode())
    return h.hexdigest()[:8]


def run(output_dir=None, seed=config.RANDOM_STATE, split_path=None):
    """Train và ghi artifact vào output_dir. Mặc định runs/staging/: chưa qua đánh giá và cổng phát hành.

    Muốn đưa vào kho models/<phiên bản>/ thì chạy cả pipeline: python -m src.pipeline
    """
    output_dir = Path(output_dir or config.RUNS_DIR / "staging")
    output_dir.mkdir(parents=True, exist_ok=True)
    splits, stats = load_split(seed, split_path)
    source = stats["split_source"]

    fitted, features = train_binary(splits.train)
    best_name, val_ap = select_model(fitted, splits.val)

    best_model = fitted[best_name]
    X_val = engineer_features(splits.val)
    p_val = best_model.predict_proba(X_val)[:, 1]
    y_val = splits.val[config.TARGET].values

    t = choose_threshold(y_val, p_val)
    t.update(choose_watch_threshold(y_val, p_val))

    mode_models = train_failure_types(splits.train, best_name)

    params = best_model.get_params(deep=False)
    serializable_params = {
        k: (v if isinstance(v, (int, float, str, bool, type(None))) else str(v))
        for k, v in params.items()
    }
    digest = _version_hash(config.DATA_PATH, features, best_name, serializable_params, source.get("sha256"), seed)
    version = f"maintai-ml-{digest}"

    model_card = {
        "model_version": version,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "task": "binary machine failure classification (AI4I 2020)",
        "selected_model": best_name,
        "candidate_val_pr_auc": val_ap,
        "features": features,
        "forbidden_columns_excluded": config.FORBIDDEN_FEATURES,
        "split_protocol": {
            **config.SPLIT,
            "stratify": config.TARGET,
            "seed": seed,
        },
        "split_source": source,
        # Mã băm nguyên byte của file dữ liệu đã train; tools/register_model.py đăng ký giá trị này (qua
        # MANIFEST.json), không băm lại file data lúc đăng ký vì file có thể đã đổi từ khi train.
        "training_data_sha256": hashlib.sha256(config.DATA_PATH.read_bytes()).hexdigest(),
        # Định danh trong data/datasets.json; None khi train tay trên file chưa đăng ký (pipeline không cho phép)
        "dataset_id": (datasets.lookup(config.DATA_PATH) or {}).get("dataset_id"),
        "class_handling": "class_weight balanced (logreg/rf) | balanced sample weights (gb)",
        # Ngưỡng KHÔNG nằm trong model card — xem policy.json (policy_version riêng)
        "policy_file": "policy.json",
        "validation_stats": stats,
        "validation_metrics": {
            "pr_auc": val_ap[best_name],
            "recall_at_alert": t["val_recall_at_alert"],
            "precision_at_alert": t["val_precision_at_alert"],
        },
        "sklearn_version": __import__("sklearn").__version__,
        # Truy vết code và môi trường (Ch. 24); không vào model_version để cùng dữ liệu và tham số thì cùng tên
        "code": git_info(),
        "python_version": __import__("platform").python_version(),
        "libraries": libraries(),
        "failure_type_models": {
            m: best_name for m in config.FAILURE_MODES
        },
    }

    policy = build_policy(
        thresholds={"alert": t["alert"], "watch": t["watch"]},
        model_version=version,
        validation_metrics={
            "val_recall_at_alert": t["val_recall_at_alert"],
            "val_precision_at_alert": t["val_precision_at_alert"],
        },
    )

    joblib.dump(best_model, output_dir / "binary_model.joblib")
    joblib.dump(mode_models, output_dir / "failure_type_models.joblib")
    with open(output_dir / "model_card.json", "w", encoding="utf-8") as f:
        json.dump(model_card, f, indent=2, ensure_ascii=False, default=str)
    with open(output_dir / "policy.json", "w", encoding="utf-8") as f:
        json.dump(policy, f, indent=2, ensure_ascii=False, default=str)
    # Hybrid luật và ML: cổng TWF chọn trên validation, cùng nguyên tắc với ngưỡng (src/hybrid.py)
    hybrid_cfg = hybrid.fit(splits.val, p_val, policy, version)
    hybrid.write(hybrid_cfg, output_dir)

    print(f"Đã chọn mô hình: {best_name}")
    print("Val PR-AUC:", json.dumps(val_ap, indent=2))
    print(f"Ngưỡng alert={t['alert']:.4f} | watch={t['watch']:.4f}")
    print(f"Val @ alert: recall={t['val_recall_at_alert']:.3f}, precision={t['val_precision_at_alert']:.3f}")
    print(f"Phiên bản mô hình: {version}")
    print(f"Phiên bản policy:  {policy['policy_version']}")
    print(f"Phiên bản hybrid:  {hybrid_cfg['hybrid_version']}, cổng TWF {hybrid_cfg['twf_min_risk']}")
    return model_card


if __name__ == "__main__":
    import argparse
    import sys
    sys.stdout.reconfigure(encoding="utf-8")  # console Windows mặc định không in được tiếng Việt
    ap = argparse.ArgumentParser(description="Huấn luyện mô hình MaintAI")
    ap.add_argument("--split", help="file protocol chung: CSV hai cột UDI, split (train|val|test)")
    ap.add_argument("--out", type=Path, help="thư mục ghi artifact; mặc định runs/staging/")
    args = ap.parse_args()
    run(output_dir=args.out, split_path=args.split)
