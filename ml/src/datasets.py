"""Sổ đăng ký dataset (Ch. 24 truy vết dữ liệu, G45 datasheet).

Mỗi file dữ liệu dùng để train hay đánh giá có một dòng trong data/datasets.json. Định danh `dataset_id` là
`<tên>-<8 ký tự đầu mã băm>`, mã băm tính trên nguyên byte của file, nên cùng tên là cùng nội dung. Pipeline chỉ
train trên file đã đăng ký; muốn thêm dữ liệu thì đăng ký qua pull request để có người review. Thông tin cho người
đọc (nguồn, cách thu thập, giới hạn) ở data/DATASHEET.md.

File đã đăng ký không được sửa: test_datasets.py đỏ khi nội dung lệch mã băm. Thư mục data/ được đánh dấu `-text`
trong .gitattributes để Git không đổi CRLF/LF, nên mã băm giống nhau trên Windows, CI và image.

  python -m src.datasets                                   kiểm mọi dataset đã đăng ký; mã thoát 1 nếu lệch
  python -m src.datasets register data/x.csv --name ... --source ... --license ... --description ...
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import pandas as pd

from . import config

ID_LEN = 8
KINDS = ("reference", "operational")


class DatasetError(Exception):
    pass


def file_sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def dataset_id(name: str, sha256: str) -> str:
    return f"{name}-{sha256[:ID_LEN]}"


def load(registry: Path | None = None) -> list[dict]:
    path = Path(registry or config.DATASETS_PATH)
    if not path.is_file():
        return []
    return json.loads(path.read_text(encoding="utf-8"))["datasets"]


def by_sha(sha256: str, registry: Path | None = None) -> dict | None:
    return next((d for d in load(registry) if d["sha256"] == sha256), None)


def lookup(path: Path, registry: Path | None = None) -> dict | None:
    """Dòng đăng ký của file này theo nội dung, None nếu chưa đăng ký."""
    return by_sha(file_sha256(path), registry)


def require(path: Path, registry: Path | None = None) -> dict:
    entry = lookup(path, registry)
    if entry is None:
        raise DatasetError(f"{Path(path).name} chưa đăng ký trong {Path(registry or config.DATASETS_PATH).name} "
                           f"(mã băm {file_sha256(path)[:12]}…): đăng ký bằng python -m src.datasets register qua PR")
    return entry


def problems(registry: Path | None = None, root: Path | None = None) -> list[str]:
    """Lỗi của sổ đăng ký: file đã đăng ký bị sửa, trùng định danh, định danh không khớp mã băm."""
    root = Path(root or config.PROJECT_DIR)
    out, seen = [], set()
    for d in load(registry):
        if d["dataset_id"] in seen:
            out.append(f"{d['dataset_id']} đăng ký hai lần")
        seen.add(d["dataset_id"])
        if d["dataset_id"] != dataset_id(d["name"], d["sha256"]):
            out.append(f"{d['dataset_id']} không khớp tên và mã băm đã ghi")
        if d.get("kind") not in KINDS:
            out.append(f"{d['dataset_id']} có kind {d.get('kind')!r}, phải là một trong {KINDS}")
        f = root / d["path"]
        if not f.is_file():
            out.append(f"{d['dataset_id']}: thiếu file {d['path']}")
        elif file_sha256(f) != d["sha256"]:
            out.append(f"{d['dataset_id']}: {d['path']} đã bị sửa sau khi đăng ký")
    return out


def describe(path: Path) -> dict:
    """Số dòng và cột của file CSV, ghi vào sổ để người đọc không phải mở file."""
    df = pd.read_csv(path)
    return {"n_rows": int(len(df)), "columns": list(df.columns)}


def register(path: Path, *, name: str, source: str, license: str, description: str, kind: str = "reference",
             extra: dict | None = None, registry: Path | None = None, root: Path | None = None) -> dict:
    registry, root = Path(registry or config.DATASETS_PATH), Path(root or config.PROJECT_DIR)
    path = Path(path).resolve()
    if kind not in KINDS:
        raise DatasetError(f"kind phải là một trong {KINDS}")
    sha = file_sha256(path)
    existing = by_sha(sha, registry)
    if existing:
        raise DatasetError(f"nội dung này đã đăng ký là {existing['dataset_id']}")
    try:
        rel = path.relative_to(root.resolve()).as_posix()
    except ValueError as e:
        raise DatasetError(f"{path} nằm ngoài {root}: dataset phải nằm trong repo") from e
    entry = {"dataset_id": dataset_id(name, sha), "name": name, "kind": kind, "path": rel, "sha256": sha,
             "bytes": path.stat().st_size, **describe(path), "source": source, "license": license,
             "description": description, "registered_at": time.strftime("%Y-%m-%d"), **(extra or {})}
    rows = load(registry) + [entry]
    rows.sort(key=lambda d: (d["name"], d["registered_at"], d["dataset_id"]))
    registry.write_text(json.dumps({"format": 1, "datasets": rows}, indent=2, ensure_ascii=False) + "\n",
                        encoding="utf-8", newline="\n")
    return entry


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Sổ đăng ký dataset của MaintAI ML")
    sub = ap.add_subparsers(dest="cmd")
    reg = sub.add_parser("register", help="đăng ký một file dữ liệu mới")
    reg.add_argument("path", type=Path)
    reg.add_argument("--name", required=True, help="tên ngắn, ví dụ ai4i2020 hay xuong-a-2026q4")
    reg.add_argument("--source", required=True, help="nguồn: URL, hoặc truy vấn và khoảng thời gian đã xuất")
    reg.add_argument("--license", required=True)
    reg.add_argument("--description", required=True)
    reg.add_argument("--kind", choices=KINDS, default="reference")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    if args.cmd == "register":
        try:
            entry = register(args.path, name=args.name, source=args.source, license=args.license,
                             description=args.description, kind=args.kind)
        except DatasetError as e:
            print(f"không đăng ký được: {e}")
            return 1
        print(f"đã đăng ký {entry['dataset_id']} ({entry['n_rows']} dòng)")
        return 0
    found = problems()
    for p in found:
        print("LỖI:", p)
    if not found:
        print(f"{len(load())} dataset khớp mã băm đã đăng ký")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
