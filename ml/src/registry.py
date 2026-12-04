"""Chọn phiên bản mô hình để phục vụ (Ch. 10 triển khai, Ch. 24 phiên bản).

Cấu trúc kho mô hình đã thống nhất trong kế hoạch triển khai:

    models/
      registry.json              {"current": "maintai-ml-b0f0d488"}
      maintai-ml-b0f0d488/       binary_model.joblib, failure_type_models.joblib, model_card.json, policy.json
      maintai-ml-xxxxxxxx/       phiên bản cũ, giữ lại để rollback

Thứ tự chọn:
1. Biến môi trường MODEL_VERSION: dùng đúng thư mục models/<MODEL_VERSION>/.
2. Không có biến: dùng phiên bản "current" trong registry.json.
3. Chưa có registry.json: dùng các file đặt thẳng trong models/ (cách bố trí cũ, trước khi có kho).

Phiên bản được yêu cầu mà không tìm thấy, hoặc model_card bên trong ghi phiên bản khác, thì báo lỗi
ngay: dịch vụ không khởi động còn hơn phục vụ nhầm mô hình. Riêng cách bố trí cũ vẫn chấp nhận
MODEL_VERSION khi model_card trong models/ đúng phiên bản đó.

resolve() chỉ chọn thư mục và kiểm đủ file. verify() kiểm thêm niêm phong (MANIFEST.json, src/manifest.py) và
phiên bản scikit-learn; dịch vụ gọi cả hai trước khi nạp pickle (src/predict.py).
"""
import json
import os
from pathlib import Path

from . import config
from . import manifest as manifest_mod

ENV_VAR = "MODEL_VERSION"
REGISTRY_FILE = "registry.json"
ARTIFACTS = ("binary_model.joblib", "failure_type_models.joblib", "model_card.json", "policy.json")
OPTIONAL_ARTIFACTS = ("hybrid.json",)   # phiên bản cũ chưa có thì dùng cấu hình mặc định của src/hybrid.py


class ModelVersionError(RuntimeError):
    """Không xác định được phiên bản mô hình hợp lệ để phục vụ."""


def _card_version(d: Path) -> str | None:
    card = d / "model_card.json"
    if not card.is_file():
        return None
    return json.loads(card.read_text(encoding="utf-8")).get("model_version")


def _check_complete(d: Path, version: str) -> Path:
    missing = [a for a in ARTIFACTS if not (d / a).is_file()]
    if missing:
        raise ModelVersionError(f"phiên bản {version} thiếu file: {', '.join(missing)}")
    found = _card_version(d)
    if found != version:
        raise ModelVersionError(f"thư mục {d.name} có model_card ghi {found}, không khớp phiên bản yêu cầu {version}")
    return d


def available(root=None) -> list[str]:
    """Các phiên bản có trong kho, kể cả phiên bản đặt thẳng trong models/."""
    root = Path(root or config.MODELS_DIR)
    found = sorted(p.name for p in root.iterdir() if p.is_dir() and _card_version(p) == p.name) if root.is_dir() else []
    flat = _card_version(root)
    if flat and flat not in found:
        found.append(flat)
    return found


def resolve(root=None, requested: str | None = None) -> tuple[Path, str]:
    """Trả (thư mục chứa artifact, nguồn của lựa chọn). requested=None thì đọc biến môi trường."""
    root = Path(root or config.MODELS_DIR)
    if requested is None:
        requested = os.environ.get(ENV_VAR, "").strip() or None

    registry = root / REGISTRY_FILE
    if requested:
        source = f"env {ENV_VAR}"
    elif registry.is_file():
        requested = json.loads(registry.read_text(encoding="utf-8")).get("current")
        if not requested:
            raise ModelVersionError(f"{registry} không có trường 'current'")
        source = REGISTRY_FILE
    else:
        version = _card_version(root)
        if version is None:
            raise ModelVersionError(f"không có mô hình trong {root}")
        return _check_complete(root, version), "models/ (chưa có registry)"

    if (root / requested).is_dir():
        return _check_complete(root / requested, requested), source
    if _card_version(root) == requested:
        return _check_complete(root, requested), source
    raise ModelVersionError(f"không có phiên bản {requested} ({source}); hiện có: {', '.join(available(root)) or 'không'}")


def verify(d: Path) -> dict:
    """Thư mục phiên bản còn nguyên như lúc niêm phong và môi trường nạp được pickle của nó. Trả manifest.

    Lệch thì ném ModelVersionError: pickle bị sửa, file thêm sau khi niêm phong (như hybrid.json của b0f0d488
    trước khi có manifest) hay scikit-learn khác phiên bản lúc train đều không được phục vụ.
    """
    d = Path(d)
    found = manifest_mod.problems(d)
    if found:
        raise ModelVersionError(f"phiên bản {d.name} không khớp niêm phong: " + "; ".join(found))
    card = json.loads((d / "model_card.json").read_text(encoding="utf-8"))
    import sklearn
    if card.get("sklearn_version") != sklearn.__version__:
        raise ModelVersionError(f"phiên bản {d.name} train bằng scikit-learn {card.get('sklearn_version')}, "
                                f"môi trường đang có {sklearn.__version__}: dùng requirements-serve.lock")
    return manifest_mod.load(d)


def active_dir(root=None) -> Path:
    return resolve(root)[0]
