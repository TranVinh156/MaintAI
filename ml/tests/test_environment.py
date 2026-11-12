"""File khóa môi trường (Ch. 24): image dịch vụ và CI cài đúng các phiên bản đã kiểm thử.

Sinh lại bằng tools/lock_requirements.sh mỗi khi sửa requirements*.txt; test này đỏ nếu quên.
"""
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ML_DIR = Path(__file__).resolve().parent.parent


def _requirements(path: Path) -> list[Requirement]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line:
            continue
        if line.startswith("-r "):
            out += _requirements(path.parent / line[3:].strip())
        else:
            out.append(Requirement(line))
    return out


def _lock(path: Path) -> dict[str, str]:
    pins = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            name, _, version = line.partition("==")
            assert version, f"{path.name}: dòng chưa ghim phiên bản: {line}"
            pins[canonicalize_name(name)] = version
    return pins


@pytest.mark.parametrize("target", ["serve", "test"])
def test_lock_satisfies_requirements(target):
    pins = _lock(ML_DIR / f"requirements-{target}.lock")
    for req in _requirements(ML_DIR / f"requirements-{target}.txt"):
        name = canonicalize_name(req.name)
        assert name in pins, f"requirements-{target}.lock thiếu {req.name}: chạy lại tools/lock_requirements.sh"
        assert req.specifier.contains(pins[name]), f"{req.name}=={pins[name]} không thỏa {req.specifier}"


def test_serve_lock_is_subset_of_test_lock():
    serve, test = _lock(ML_DIR / "requirements-serve.lock"), _lock(ML_DIR / "requirements-test.lock")
    differ = {n: (v, test.get(n)) for n, v in serve.items() if test.get(n) != v}
    assert not differ, f"CI và image dịch vụ cài khác phiên bản: {differ}"


def test_locked_sklearn_matches_trained_model(card):
    assert _lock(ML_DIR / "requirements-serve.lock")["scikit-learn"] == card["sklearn_version"]


def test_dockerfile_installs_from_lock():
    assert "pip install --no-cache-dir -r requirements-serve.lock" in (ML_DIR / "Dockerfile").read_text(encoding="utf-8")
