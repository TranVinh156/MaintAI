"""So protocol chia dữ liệu: ngẫu nhiên phân tầng (protocol hiện tại) vs theo thứ tự UDI (longitudinal).

AI4I có phụ thuộc tuần tự theo UDI (tool wear cộng dồn, nhiệt độ tự tương quan ~0.999), nên chia ngẫu nhiên
đặt các dòng gần như trùng nhau vào cả train và test (Ch.15, Pitfall "dependence"). Script train lại cùng cấu hình
mô hình chính (src.train.MODELS + fit_with_class_weights), chọn ngưỡng trên validation như train.py, rồi so test.

Chạy với thư mục làm việc là ml/:
    cd ml && <venv-python> ../.claude/skills/mlip-audit/scripts/split_protocol_check.py
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path.cwd()))
from src import config  # noqa: E402
from src.data import engineer_features, load_raw, make_splits  # noqa: E402
from src.rules import rule_alert  # noqa: E402
from src.train import MODELS, NEEDS_SAMPLE_WEIGHTS, choose_threshold, fit_with_class_weights  # noqa: E402

NAME = "gradient_boosting"


def fit(train):
    X, y = engineer_features(train), train[config.TARGET].values
    if NAME in NEEDS_SAMPLE_WEIGHTS:
        return fit_with_class_weights(MODELS[NAME], X, y)
    m = MODELS[NAME]()
    m.fit(X, y)
    return m


def evaluate(label, train, val, test):
    model = fit(train)
    t = choose_threshold(val[config.TARGET].values, model.predict_proba(engineer_features(val))[:, 1])["alert"]
    y = test[config.TARGET].values
    pred = model.predict_proba(engineer_features(test))[:, 1] >= t
    core = rule_alert(test)["core"].values == 1
    tp, fp = int((pred & (y == 1)).sum()), int((pred & (y == 0)).sum())
    ctp, cfp = int((core & (y == 1)).sum()), int((core & (y == 0)).sum())
    print(f"{label:28s} hỏng test={int(y.sum()):3d} | ML@{t:.3f}: recall={tp / y.sum():.3f} "
          f"precision={tp / max(tp + fp, 1):.3f} FP={fp:3d} | luật lõi: recall={ctp / y.sum():.3f} FP={cfp}")


def main():
    raw = load_raw()
    s = make_splits(raw)
    evaluate("ngẫu nhiên phân tầng (hiện tại)", s.train, s.val, s.test)
    ordered = raw.sort_values("UDI").reset_index(drop=True)
    n = len(ordered)
    a, b = int(0.6 * n), int(0.8 * n)
    evaluate("theo thứ tự UDI 60/20/20", ordered.iloc[:a], ordered.iloc[a:b], ordered.iloc[b:])
    # Có khoảng đệm: bỏ 200 dòng ở mỗi ranh giới để giảm rò rỉ qua dòng liền kề
    evaluate("theo UDI, đệm 200 dòng", ordered.iloc[:a - 200], ordered.iloc[a:b - 200], ordered.iloc[b:])
    # Vị trí trung bình trong UDI của các dòng test ngẫu nhiên có hàng xóm (±1) nằm trong train
    udi_train = set(s.train["UDI"])
    near = np.mean([(u - 1 in udi_train) or (u + 1 in udi_train) for u in s.test["UDI"]])
    print(f"\nTỉ lệ dòng test (chia ngẫu nhiên) có dòng liền kề UDI±1 nằm trong train: {near:.1%}")
    if "--repeat" in sys.argv:
        repeated(ordered)


def _score(train, val, test):
    model = fit(train)
    t = choose_threshold(val[config.TARGET].values, model.predict_proba(engineer_features(val))[:, 1])["alert"]
    y = test[config.TARGET].values
    pred = model.predict_proba(engineer_features(test))[:, 1] >= t
    core = rule_alert(test)["core"].values == 1
    tp, fp = int((pred & (y == 1)).sum()), int((pred & (y == 0)).sum())
    return tp / y.sum(), tp / max(tp + fp, 1), int((core & (y == 1)).sum()) / y.sum()


def repeated(ordered, seeds=20, block=100):
    """Tách ảnh hưởng của rò rỉ hàng xóm: chia ngẫu nhiên theo DÒNG vs ngẫu nhiên theo KHỐI 100 dòng liền kề.

    Cả hai đều lấy mẫu đều trên toàn trục UDI (phân phối loại hỏng như nhau về kỳ vọng); chỉ khác ở chỗ chia
    theo khối không để dòng liền kề rơi vào hai tập. Chênh lệch trung bình ≈ ảnh hưởng của rò rỉ.
    """
    from src.data import make_splits as rows_split
    rows, blocks = [], []
    blk = ordered["UDI"].values // block
    ids = np.unique(blk)
    for seed in range(seeds):
        s = rows_split(ordered, seed=seed)
        rows.append(_score(s.train, s.val, s.test))
        perm = np.random.default_rng(seed).permutation(ids)
        a, b = int(0.6 * len(perm)), int(0.8 * len(perm))
        part = {i: (0 if k < a else 1 if k < b else 2) for k, i in enumerate(perm)}
        lab = np.array([part[i] for i in blk])
        blocks.append(_score(ordered[lab == 0], ordered[lab == 1], ordered[lab == 2]))
    for name, r in (("chia theo dòng (ngẫu nhiên)", rows), (f"chia theo khối {block} dòng", blocks)):
        r = np.array(r)
        ok = ((r[:, 0] >= config.TARGET_RECALL) & (r[:, 1] >= config.TARGET_PRECISION)).mean()
        print(f"{name:28s} {seeds} seed: recall ML {r[:, 0].mean():.3f} ± {r[:, 0].std():.3f} "
              f"[{r[:, 0].min():.3f}–{r[:, 0].max():.3f}] | precision {r[:, 1].mean():.3f} ± {r[:, 1].std():.3f} | "
              f"recall luật lõi {r[:, 2].mean():.3f} | đạt cả 2 mục tiêu: {ok:.0%} số seed")


if __name__ == "__main__":
    main()
