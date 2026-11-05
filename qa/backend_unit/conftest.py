"""Unit test cho module thuần của backend (không cần DB/HTTP).

Import `backend.app.*` từ gốc repo. Bỏ qua cả thư mục nếu backend chưa có.
"""
import os
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
if not (REPO_ROOT / "backend" / "app").is_dir():
    collect_ignore_glob = ["test_*.py"]
else:
    sys.path.insert(0, str(REPO_ROOT))
    # Cấu hình đọc env lúc import: cố định secret để test token tất định.
    os.environ.setdefault("SESSION_SECRET", "qa-unit-secret-0123456789abcdef")


@pytest.fixture(scope="session")
def repo_root() -> Path:
    return REPO_ROOT
