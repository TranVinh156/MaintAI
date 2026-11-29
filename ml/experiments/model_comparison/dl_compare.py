"""So sánh deep learning với Gradient Boosting đang dùng, cùng đặc trưng và cùng protocol.

Mô hình:
  mlp  : MLP 2 tầng ẩn 128-64, BatchNorm, Dropout, BCE có trọng số lớp dương (pos_weight = âm / dương)
  ftt  : FT-Transformer (Gorishniy và cộng sự 2021): mỗi đặc trưng thành một token d=64, token CLS,
         3 tầng Transformer encoder 8 head, đầu ra từ CLS
Huấn luyện: AdamW, batch 256, tối đa 200 epoch, dừng sớm theo PR-AUC trên 15% tách từ phần train.

Phần A: CV 5 fold trên train+val, cùng fold với lần sàng lọc trước (StratifiedKFold seed 7). Không dùng test.
Phần B: train trên train, chọn ngưỡng trên val theo đúng quy tắc của train.py, báo cáo test 1 lần
        để đối chiếu với Gradient Boosting. Chạy 3 seed để thấy độ dao động.
Chạy trong ml/, cần thêm experiments/requirements-dl.txt:
  python experiments/model_comparison/dl_compare.py out.json [--seeds-cv 1] [--seeds-final 3]
"""

import argparse
import json
import sys
import time

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import average_precision_score, brier_score_loss, precision_recall_curve
from sklearn.model_selection import StratifiedKFold, train_test_split
from sklearn.preprocessing import StandardScaler
from torch import nn

sys.path.insert(0, ".")
sys.stdout.reconfigure(encoding="utf-8")
from src import config  # noqa: E402
from src.data import engineer_features, load_split  # noqa: E402
from src.train import choose_threshold  # noqa: E402

torch.set_num_threads(8)
DEV = torch.device("cuda" if torch.cuda.is_available() else "cpu")


class MLP(nn.Module):
    def __init__(self, f):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(f, 128),
            nn.BatchNorm1d(128),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(128, 64),
            nn.BatchNorm1d(64),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(64, 1),
        )

    def forward(self, x):
        return self.net(x).squeeze(-1)


class FTTransformer(nn.Module):
    def __init__(self, f, d=64, layers=3, heads=8):
        super().__init__()
        self.w = nn.Parameter(torch.randn(f, d) * 0.1)
        self.b = nn.Parameter(torch.zeros(f, d))
        self.cls = nn.Parameter(torch.zeros(1, 1, d))
        layer = nn.TransformerEncoderLayer(d, heads, dim_feedforward=2 * d, dropout=0.1, batch_first=True, norm_first=True)
        self.enc = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
        self.head = nn.Sequential(nn.LayerNorm(d), nn.ReLU(), nn.Linear(d, 1))

    def forward(self, x):
        tok = x.unsqueeze(-1) * self.w + self.b  # (n, f, d)
        tok = torch.cat([self.cls.expand(len(x), -1, -1), tok], 1)
        return self.head(self.enc(tok)[:, 0]).squeeze(-1)


ARCH = {"mlp": (MLP, 1e-3), "ftt": (FTTransformer, 3e-4)}


def fit(kind, Xtr, ytr, seed, max_epochs=200, patience=20):
    """Train với dừng sớm trên 15% tách từ Xtr. Trả (model, scaler, số epoch, giây)."""
    torch.manual_seed(seed)
    np.random.seed(seed)
    Xa, Xh, ya, yh = train_test_split(Xtr, ytr, test_size=0.15, stratify=ytr, random_state=seed)
    sc = StandardScaler().fit(Xa)
    ta = torch.tensor(sc.transform(Xa), dtype=torch.float32, device=DEV)
    th = torch.tensor(sc.transform(Xh), dtype=torch.float32, device=DEV)
    ya_t = torch.tensor(ya, dtype=torch.float32, device=DEV)
    cls, lr = ARCH[kind]
    model = cls(ta.shape[1]).to(DEV)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-5)
    loss_fn = nn.BCEWithLogitsLoss(
        pos_weight=torch.tensor((ya == 0).sum() / max((ya == 1).sum(), 1), dtype=torch.float32, device=DEV)
    )
    best, best_state, wait, t0, epochs = -1.0, None, 0, time.perf_counter(), 0
    g = torch.Generator().manual_seed(seed)
    for ep in range(max_epochs):
        model.train()
        for idx in torch.randperm(len(ta), generator=g).to(DEV).split(256):
            opt.zero_grad()
            loss_fn(model(ta[idx]), ya_t[idx]).backward()
            opt.step()
        model.eval()
        with torch.no_grad():
            ap = average_precision_score(yh, torch.sigmoid(model(th)).cpu().numpy())
        epochs = ep + 1
        if ap > best + 1e-4:
            best, wait = ap, 0
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        else:
            wait += 1
            if wait >= patience:
                break
    model.load_state_dict(best_state)
    model.eval()
    return model, sc, epochs, time.perf_counter() - t0


def predict(model, sc, X):
    dev = next(model.parameters()).device
    with torch.no_grad():
        return torch.sigmoid(model(torch.tensor(sc.transform(X), dtype=torch.float32, device=dev))).cpu().numpy()


def precision_at_recall(y, p, target=0.85):
    pr, rc, _ = precision_recall_curve(y, p)
    ok = rc >= target
    return float(pr[ok].max()) if ok.any() else 0.0


def ece(y, p, bins=10):
    edges = np.linspace(0, 1, bins + 1)
    idx = np.clip(np.digitize(p, edges) - 1, 0, bins - 1)
    return float(sum(abs(y[idx == b].mean() - p[idx == b].mean()) * (idx == b).mean() for b in range(bins) if (idx == b).any()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--seeds-cv", type=int, default=1)
    ap.add_argument("--seeds-final", type=int, default=3)
    ap.add_argument("--models", default="mlp,ftt")
    a = ap.parse_args()
    print("device", DEV, torch.__version__, flush=True)
    splits, _ = load_split()
    Xtr, ytr = engineer_features(splits.train), splits.train[config.TARGET].values
    Xva, yva = engineer_features(splits.val), splits.val[config.TARGET].values
    Xte, yte = engineer_features(splits.test), splits.test[config.TARGET].values
    out = {"cv": {}, "final": {}}

    # ---------- A. CV trên train+val
    X = pd.concat([Xtr, Xva]).reset_index(drop=True)
    y = np.concatenate([ytr, yva])
    for kind in a.models.split(","):
        oof = np.zeros(len(y))
        fold_ap = []
        secs = []
        eps = []
        for tr, va in StratifiedKFold(5, shuffle=True, random_state=7).split(X, y):
            ps = []
            for s in range(a.seeds_cv):
                m, sc, e, t = fit(kind, X.iloc[tr].values, y[tr], seed=100 + s)
                ps.append(predict(m, sc, X.iloc[va].values))
                secs.append(t)
                eps.append(e)
            oof[va] = np.mean(ps, 0)
            fold_ap.append(average_precision_score(y[va], oof[va]))
        out["cv"][kind] = {
            "pr_auc_mean": round(float(np.mean(fold_ap)), 4),
            "pr_auc_sd": round(float(np.std(fold_ap)), 4),
            "precision_at_recall_085": round(precision_at_recall(y, oof), 4),
            "seconds_per_fit": round(float(np.mean(secs)), 1),
            "epochs_mean": round(float(np.mean(eps)), 1),
        }
        print("CV", kind, out["cv"][kind], flush=True)
        json.dump(out, open(a.out, "w", encoding="utf-8"), indent=2, ensure_ascii=False)

    # ---------- B. train -> ngưỡng trên val -> test
    for kind in a.models.split(","):
        runs = []
        for s in range(a.seeds_final):
            m, sc, e, t = fit(kind, Xtr.values, ytr, seed=200 + s)
            pv, pt = predict(m, sc, Xva.values), predict(m, sc, Xte.values)
            thr = choose_threshold(yva, pv)["alert"]
            pred = pt >= thr
            tp, fp, fn = int((pred & (yte == 1)).sum()), int((pred & (yte == 0)).sum()), int((~pred & (yte == 1)).sum())
            # directional giống test của repo: dao mòn thêm 10 phút, điểm giảm hơn 0,05 trên val
            worn = splits.val.copy()
            worn["Tool wear [min]"] = np.minimum(worn["Tool wear [min]"] + 10, 260)
            dirv = float((predict(m, sc, engineer_features(worn).values) < pv - 0.05).mean())
            one = Xte.values[:1]
            m = m.cpu()  # latency đo trên CPU, giống dịch vụ thật
            t1 = time.perf_counter()
            for _ in range(200):
                predict(m, sc, one)
            runs.append(
                {
                    "seed": 200 + s,
                    "threshold": round(float(thr), 4),
                    "tp": tp,
                    "fp": fp,
                    "fn": fn,
                    "recall": round(tp / (tp + fn), 4),
                    "precision": round(tp / max(tp + fp, 1), 4),
                    "val_pr_auc": round(float(average_precision_score(yva, pv)), 4),
                    "test_pr_auc": round(float(average_precision_score(yte, pt)), 4),
                    "brier": round(float(brier_score_loss(yte, pt)), 4),
                    "ece": round(ece(yte, pt), 4),
                    "directional_violation": round(dirv, 4),
                    "ms_one_record": round((time.perf_counter() - t1) / 200 * 1000, 2),
                    "params": int(sum(p.numel() for p in m.parameters())),
                    "epochs": e,
                    "train_seconds": round(t, 1),
                }
            )
            print("FINAL", kind, runs[-1], flush=True)
        out["final"][kind] = runs
    json.dump(out, open(a.out, "w", encoding="utf-8"), indent=2, ensure_ascii=False)


if __name__ == "__main__":
    main()
