"""Sinh dữ liệu kiểu AI4I 2020 theo đúng quy trình UCI mô tả, để có tập đánh giá lớn và có đời dao.

Theo trang UCI (dataset 601):
- Nhiệt độ không khí: random walk, chuẩn hóa độ lệch 2 K quanh 300 K.
- Nhiệt độ quá trình: random walk chuẩn hóa độ lệch 1 K, cộng nhiệt độ không khí và 10 K.
- Mô-men: chuẩn quanh 40 Nm, độ lệch 10 Nm, không âm.
- Mòn dao: mỗi lần gia công cộng 5, 3, 2 phút cho loại H, M, L.
- TWF: dao được thay hoặc hỏng tại một mức mòn ngẫu nhiên từ 200 đến 240 phút; 120 lần, hỏng 51 lần.
- HDF: chênh nhiệt < 8,6 K và tốc độ < 1.380 rpm. PWF: công suất < 3.500 W hoặc > 9.000 W.
- OSF: mòn × mô-men > 11.000, 12.000, 13.000 minNm cho L, M, H. RNF: mỗi lần gia công 0,1%.

UCI không ghi, nên khớp với PHẦN TRAIN của AI4I:
- Tốc độ quay: log(rpm) = 8,6791 − 0,3684 · log(mô-men) + nhiễu chuẩn độ lệch 0,0355.
- Tỉ lệ loại máy: 60, 30, 10% cho L, M, H như dữ liệu thật; trang UCI ghi 50, 30, 20%.
- Random walk nhiệt độ: một đoạn walk cho mỗi 10.000 dòng, giống một tệp AI4I.
- Chênh nhiệt quá trình trừ không khí tương quan −0,703 với nhiệt độ không khí, như phần train của AI4I.

Mỗi dòng có thêm tool_id để phân tích theo đời dao. Nhãn sinh bằng chính các luật trên, nên luật lõi
gần như đúng tuyệt đối trên dữ liệu này: chỉ dùng để đánh giá, không dùng làm bằng chứng cho xưởng thật.

Chạy trong ml/:  python experiments/augmentation/generate_ai4i.py synth.csv --rows 100000 --seed 7
"""

import argparse

import numpy as np
import pandas as pd

TYPES, TYPE_P = np.array(["L", "M", "H"]), np.array([0.6, 0.3, 0.1])
WEAR_INC = {"L": 2, "M": 3, "H": 5}
OSF_LIMIT = {"L": 11000, "M": 12000, "H": 13000}
TWF_FAIL_P = 51 / 120
RNF_P = 0.001
CHUNK = 10_000


def _walk(rng, n, sd):
    w = np.cumsum(rng.normal(size=n))
    return (w - w.mean()) / w.std() * sd


def generate(rows: int, seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    types = rng.choice(TYPES, size=rows, p=TYPE_P)
    air = np.concatenate([300 + _walk(rng, min(CHUNK, rows - i), 2.0) for i in range(0, rows, CHUNK)])
    # Chênh nhiệt quá trình trừ không khí: độ lệch 1 K như UCI, nhưng tương quan −0,703 với nhiệt độ không khí
    # như đo được trên phần train của AI4I; nếu để độc lập thì PSI nhiệt độ quá trình 0,28 và HDF cao hơn thật 26%.
    rho = -0.703
    walk_d = np.concatenate([_walk(rng, min(CHUNK, rows - i), 1.0) for i in range(0, rows, CHUNK)])
    proc = air + 10 + rho * (air - 300) / 2.0 + np.sqrt(1 - rho**2) * walk_d
    torque = np.clip(rng.normal(40, 10, rows), 3.0, None).round(1)
    rpm = np.round(np.exp(8.6791 - 0.3684 * np.log(torque) + rng.normal(0, 0.0355, rows)))
    air, proc = air.round(1), proc.round(1)  # nhãn tính trên đúng số đã làm tròn, như luật trong ml/src/rules.py

    wear, twf, tool_id = np.zeros(rows), np.zeros(rows, int), np.zeros(rows, int)
    w, tid, thr = 0.0, 0, rng.uniform(200, 240)
    for i in range(rows):
        w += WEAR_INC[types[i]]
        wear[i], tool_id[i] = w, tid
        if w >= thr:  # dao tới mức mòn đã bốc thăm: thay dao, đôi khi là hỏng
            twf[i] = rng.random() < TWF_FAIL_P
            w, tid, thr = 0.0, tid + 1, rng.uniform(200, 240)

    omega = rpm * 2 * np.pi / 60
    power = torque * omega
    hdf = ((proc - air) < 8.6) & (rpm < 1380)
    pwf = (power < 3500) | (power > 9000)
    osf = wear * torque > np.vectorize(OSF_LIMIT.get)(types)
    rnf = rng.random(rows) < RNF_P
    df = pd.DataFrame(
        {
            "UDI": np.arange(1, rows + 1),
            "Product ID": [f"{t}{i:05d}" for i, t in enumerate(types)],
            "Type": types,
            "Air temperature [K]": air.round(1),
            "Process temperature [K]": proc.round(1),
            "Rotational speed [rpm]": rpm.astype(int),
            "Torque [Nm]": torque.round(1),
            "Tool wear [min]": wear.astype(int),
            "TWF": twf,
            "HDF": hdf.astype(int),
            "PWF": pwf.astype(int),
            "OSF": osf.astype(int),
            "RNF": rnf.astype(int),
            "tool_id": tool_id,
        }
    )
    df.insert(8, "Machine failure", df[["TWF", "HDF", "PWF", "OSF", "RNF"]].max(axis=1))
    return df


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--rows", type=int, default=100_000)
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    __import__("sys").stdout.reconfigure(encoding="utf-8")
    d = generate(a.rows, a.seed)
    d.to_csv(a.out, index=False)
    print(a.out, len(d), "dòng,", int(d["Machine failure"].sum()), "ca hỏng")
