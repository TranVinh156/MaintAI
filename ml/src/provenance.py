"""Thông tin truy vết ghi vào model card (Ch. 24): code nào, môi trường nào đã tạo ra mô hình."""
import subprocess
from importlib import metadata

from . import config


def _git(*args) -> str | None:
    try:
        out = subprocess.run(["git", *args], cwd=config.PROJECT_DIR, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


def git_info() -> dict:
    """Commit đang checkout và có sửa đổi chưa commit hay không; None khi chạy ngoài repo Git."""
    commit = _git("rev-parse", "HEAD")
    if commit is None:
        return {"commit": None, "dirty": None}
    status = _git("status", "--porcelain", "--", ".")
    return {"commit": commit, "dirty": bool(status)}


def libraries() -> dict[str, str]:
    """Phiên bản của mọi thư viện đang cài, sắp theo tên, để so với file khóa."""
    found = {}
    for dist in metadata.distributions():
        name = dist.metadata["Name"]
        if name:
            found[name.lower()] = dist.version
    return dict(sorted(found.items()))
