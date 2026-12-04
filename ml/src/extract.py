"""Xuất dữ liệu vận hành thành một dataset bất biến (G36, Ch. 24): lần train đầu trên dữ liệu thật phải tái tạo được.

Lấy các bản ghi cảm biến trong một khoảng thời gian, kèm dự đoán phục vụ và nhãn từ kết quả đóng cảnh báo
(v_feedback_labels), ghi thành data/operational/<dataset_id>.csv rồi đăng ký vào data/datasets.json với loại
`operational`. Truy vấn chạy dưới vai trò chỉ đọc maintai_analyst (SET ROLE), nên công cụ không ghi được gì vào DB.

Tên cột đặc trưng giống AI4I để dùng lại code ML. Nhãn chỉ có ở bản ghi đã gây cảnh báo và đã đóng: không dùng
trực tiếp để train hay tính Recall (xem data/DATASHEET.md).

Công cụ không cần driver PostgreSQL: gửi SQL vào lệnh psql cho trước và đọc CSV trả về.

  cd ml && python -m src.extract --from 2026-11-01 --to 2026-12-01 \\
      --psql "docker compose exec -T db psql -U postgres -d maintai"

Nội dung giống hệt một dataset đã đăng ký thì không tạo file mới. Khi tổng dữ liệu vận hành vượt vài chục MB, chuyển
nội dung file sang DVC; datasets.json vẫn ở trong Git và vẫn là nơi giữ mã băm.
"""
import argparse
import csv
import hashlib
import io
import shlex
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

from . import config, datasets
from .provenance import git_info

OUT_DIR = config.PROJECT_DIR / "data" / "operational"

QUERY = """\
SELECT r.id AS reading_id,
       to_char(r.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at_utc,
       m.code AS machine_code,
       m.machine_type_code AS "Type",
       r.air_temp_k AS "Air temperature [K]",
       r.process_temp_k AS "Process temperature [K]",
       r.rotational_speed_rpm AS "Rotational speed [rpm]",
       r.torque_nm AS "Torque [Nm]",
       r.tool_wear_min AS "Tool wear [min]",
       r.quality_status,
       r.source_row_id,
       p.mode AS prediction_mode,
       p.risk_score,
       p.alert_level,
       p.model_version,
       p.policy_version,
       p.decision_version,
       p.alert_source,
       f.label,
       f.outcome
FROM sensor_readings r
JOIN machines m ON m.id = r.machine_id
LEFT JOIN predictions p ON p.reading_id = r.id AND p.purpose = 'SERVING'
LEFT JOIN LATERAL (SELECT v.label, v.outcome FROM v_feedback_labels v WHERE v.reading_id = r.id
                   ORDER BY v.closed_at DESC LIMIT 1) f ON true
WHERE r.received_at >= {start} AND r.received_at < {end}
ORDER BY r.received_at, r.id"""


def _literal(d: date) -> str:
    return f"(timestamp '{d.isoformat()}' AT TIME ZONE 'Asia/Ho_Chi_Minh')"


def build_sql(start: date, end: date) -> str:
    """SQL gửi cho psql. Mốc thời gian là 0 giờ theo giờ Việt Nam, khoảng nửa mở [start, end)."""
    if end <= start:
        raise ValueError("--to phải sau --from")
    query = QUERY.format(start=_literal(start), end=_literal(end))
    return ("SET ROLE maintai_analyst;\n"
            f"COPY ({query}) TO STDOUT WITH (FORMAT csv, HEADER);\n")


def query_sha256() -> str:
    """Mã băm của truy vấn: đổi truy vấn thì dataset xuất cùng khoảng thời gian cũng khác."""
    return hashlib.sha256(QUERY.encode()).hexdigest()


def run_psql(command: str, sql: str) -> bytes:
    proc = subprocess.run(shlex.split(command) + ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                          input=sql.encode(), capture_output=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"psql lỗi ({proc.returncode}): {proc.stderr.decode(errors='replace').strip()}")
    # Chuẩn hóa xuống dòng: docker exec trên Windows có thể thêm CR, làm cùng dữ liệu ra mã băm khác.
    return proc.stdout.replace(b"\r\n", b"\n")


def summarize(content: bytes) -> dict:
    rows = list(csv.DictReader(io.StringIO(content.decode("utf-8"))))
    labels = {"1": 0, "0": 0, "": 0}
    for r in rows:
        labels[r["label"]] = labels.get(r["label"], 0) + 1
    return {"n_machines": len({r["machine_code"] for r in rows}),
            "quality": {q: sum(r["quality_status"] == q for r in rows) for q in ("VALID", "SUSPECT", "INVALID")},
            "labels": {"failure": labels["1"], "no_failure": labels["0"], "unlabeled": labels[""]}}


def extract(start: date, end: date, psql: str, *, name: str | None = None, out_dir: Path | None = None,
            registry: Path | None = None, root: Path | None = None) -> dict:
    out_dir = Path(out_dir or OUT_DIR)
    content = run_psql(psql, build_sql(start, end))
    if content.count(b"\n") <= 1:
        raise RuntimeError(f"không có bản ghi nào trong [{start}, {end})")
    sha = hashlib.sha256(content).hexdigest()
    existing = datasets.by_sha(sha, registry)
    if existing:
        return {**existing, "created": False}
    name = name or f"ops-{start:%Y%m%d}-{end:%Y%m%d}"
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{datasets.dataset_id(name, sha)}.csv"
    with tempfile.NamedTemporaryFile(dir=out_dir, delete=False) as tmp:
        tmp.write(content)
    Path(tmp.name).replace(path)
    stats = summarize(content)
    entry = datasets.register(
        path, name=name, kind="operational", registry=registry, root=root,
        source=f"MaintAI DB: sensor_readings nhận trong [{start}, {end}) giờ Việt Nam, truy vấn src/extract.py",
        license="Nội bộ: dữ liệu vận hành của xưởng, không phát hành ra ngoài",
        description=(f"{stats['n_machines']} máy; nhãn từ đóng cảnh báo: {stats['labels']['failure']} hỏng, "
                     f"{stats['labels']['no_failure']} không hỏng, {stats['labels']['unlabeled']} chưa có nhãn"),
        extra={"window": {"from": start.isoformat(), "to": end.isoformat(), "timezone": "Asia/Ho_Chi_Minh"},
               "query_sha256": query_sha256(), "extracted_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
               "extractor_code": git_info(), **stats})
    return {**entry, "created": True}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Xuất dữ liệu vận hành thành dataset đã đăng ký")
    ap.add_argument("--from", dest="start", type=date.fromisoformat, required=True, help="ngày đầu, gồm cả ngày này")
    ap.add_argument("--to", dest="end", type=date.fromisoformat, required=True, help="ngày cuối, không gồm ngày này")
    ap.add_argument("--psql", default="psql", help="lệnh psql đã trỏ tới DB, ví dụ \"docker compose exec -T db psql "
                                                   "-U postgres -d maintai\"; mặc định dùng biến PG* của môi trường")
    ap.add_argument("--name", help="tên dataset; mặc định ops-<từ>-<tới>")
    ap.add_argument("--print-sql", action="store_true", help="chỉ in SQL rồi thoát")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    if args.print_sql:
        print(build_sql(args.start, args.end), end="")
        return 0
    try:
        entry = extract(args.start, args.end, args.psql, name=args.name)
    except (RuntimeError, ValueError, datasets.DatasetError) as e:
        print(f"không xuất được: {e}")
        return 1
    verb = "đã xuất và đăng ký" if entry["created"] else "nội dung trùng dataset đã có"
    print(f"{verb} {entry['dataset_id']}: {entry['n_rows']} dòng, {entry['path']}")
    if entry["created"]:
        print("thêm một mục cho dataset này vào data/DATASHEET.md rồi mở PR kèm datasets.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
