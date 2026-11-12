"""Lệnh kiểm tra drift cho một cửa sổ dữ liệu mới, gắn với quy tắc train lại (Ch. 11 kích hoạt pipeline, Ch. 16).

Đầu vào: file CSV có cột Type và 5 cột cảm biến theo tên AI4I, ví dụ dữ liệu một tuần xuất từ bảng
sensor_readings. Tham chiếu là tập train của protocol chia hiện tại; risk score tính bằng mô hình đang phục vụ.

Quy tắc, ghi đầy đủ trong docs/trien-khai-ml.md:
  OK     không làm gì
  WARN   theo dõi thêm một cửa sổ; WARN hai cửa sổ liên tiếp thì xử lý như ALERT
  ALERT  mở việc điều tra: lỗi cảm biến, đổi đơn vị hay vận hành thật sự khác; nếu là thay đổi thật thì
         thu thêm dữ liệu có nhãn rồi train lại và đánh giá lại trước khi phát hành

Mã thoát: 0 OK, 1 WARN, 2 ALERT, để CI hoặc lịch chạy dùng trực tiếp.

Chạy:  cd ml && python -m src.drift_check cua-so.csv [--out reports/drift.json]
"""
import argparse
import json
import sys
from pathlib import Path

import pandas as pd

from . import config
from .data import engineer_features, load_split, validate_record
from .drift import drift_report
from .predict import _load

EXIT = {"OK": 0, "WARN": 1, "ALERT": 2}
ACTION = {
    "OK": "Không có drift đáng kể; không cần làm gì.",
    "WARN": "Drift nhẹ; theo dõi cửa sổ kế tiếp. Hai cửa sổ WARN liên tiếp thì xử lý như ALERT.",
    "ALERT": "Drift rõ; điều tra nguyên nhân trước. Chỉ train lại khi xác nhận vận hành thật sự thay đổi và đã có nhãn mới.",
}
COLUMNS = ["Type", *config.VALID_RANGES]


def _risk(df: pd.DataFrame):
    _card, binary, _modes = _load(None)
    ok = df[[not validate_record(r) for r in df[COLUMNS].to_dict("records")]]
    return binary.predict_proba(engineer_features(ok))[:, 1] if len(ok) else None


def check(current: pd.DataFrame) -> dict:
    missing = [c for c in COLUMNS if c not in current.columns]
    if missing:
        raise ValueError(f"file thiếu cột: {missing}")
    reference = load_split()[0].train
    card = _load(None)[0]
    report = drift_report(reference, current, _risk(reference), _risk(current))
    report["model_version"] = card["model_version"]
    report["action"] = ACTION[report["overall"]]
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("current", type=Path, help="CSV của cửa sổ dữ liệu cần kiểm tra")
    ap.add_argument("--out", type=Path, help="ghi báo cáo JSON ra file này")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    report = check(pd.read_csv(args.current))
    text = json.dumps(report, indent=2, ensure_ascii=False)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, encoding="utf-8")
    worst = {k: v for k, v in report["features"].items() if v["level"] != "OK"}
    print(f"Kết quả: {report['overall']}  ({report['n_current']} bản ghi, lỗi {report['unreliable_rate']:.1%})")
    for name, f in worst.items():
        print(f"  {name}: PSI {f['psi']} {f['level']}")
    if "risk_score" in report:
        print(f"  risk score: PSI {report['risk_score']['psi']} {report['risk_score']['level']}")
    print(report["action"])
    return EXIT[report["overall"]]


if __name__ == "__main__":
    sys.exit(main())
