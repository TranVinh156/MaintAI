"""So code ML giữa hai repo và đồng bộ một chiều (Ch. 24: một nguồn sự thật).

Nguồn chính là thư mục ml/ trong repo MaintAI, vì Docker Compose build dịch vụ từ đây. Repo maintai-ml
là bản sao để làm việc riêng phần ML; mọi thay đổi vào nguồn chính trước rồi mới sao sang.

So các file Git đang theo dõi ở hai bên, bỏ qua khác biệt xuống dòng CRLF và LF. Các file riêng của từng
repo được bỏ qua: README.md, .gitignore, workflow CI.

Chạy (trong ml/ của MaintAI):
  python tools/sync_check.py ../../maintai-ml            báo khác biệt; mã thoát 1 nếu có lệch
  python tools/sync_check.py ../../maintai-ml --write    sao file từ nguồn chính sang, xóa file thừa bên kia
"""
import argparse
import subprocess
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parent.parent
REPO_SPECIFIC = {"README.md", ".gitignore"}
REPO_SPECIFIC_PREFIX = (".github/",)


def tracked(root: Path) -> set[str]:
    out = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True).stdout
    return {p for p in out.decode("utf-8").split("\0") if p and p not in REPO_SPECIFIC
            and not p.startswith(REPO_SPECIFIC_PREFIX) and (root / p).is_file()}


def _same(a: Path, b: Path) -> bool:
    return a.read_bytes().replace(b"\r\n", b"\n") == b.read_bytes().replace(b"\r\n", b"\n")


def compare(source: Path, target: Path) -> dict[str, list[str]]:
    src, dst = tracked(source), tracked(target)
    return {
        "chỉ có ở nguồn chính": sorted(src - dst),
        "chỉ có ở bản sao": sorted(dst - src),
        "khác nội dung": sorted(p for p in src & dst if not _same(source / p, target / p)),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("target", type=Path, help="thư mục gốc của bản sao, ví dụ checkout của maintai-ml")
    ap.add_argument("--write", action="store_true", help="đồng bộ bản sao theo nguồn chính")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    diff = compare(SOURCE, args.target.resolve())
    for kind, paths in diff.items():
        for p in paths:
            print(f"{kind}: {p}")
    if not any(diff.values()):
        print("hai repo khớp nhau")
        return 0
    if not args.write:
        return 1
    for p in diff["chỉ có ở nguồn chính"] + diff["khác nội dung"]:
        dst = args.target / p
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes((SOURCE / p).read_bytes())
    for p in diff["chỉ có ở bản sao"]:
        (args.target / p).unlink()
    print("đã đồng bộ; xem lại bằng git status ở bản sao rồi commit")
    return 0


if __name__ == "__main__":
    sys.exit(main())
