"""Niêm phong phiên bản mô hình (Ch. 24): MANIFEST.json ghi mã băm của mọi file trong thư mục phiên bản.

Thư mục phiên bản đã niêm phong thì không được sửa. Thêm, xóa hay đổi một file đều làm manifest lệch: dịch vụ ML
không khởi động (src/predict.py) và CI đỏ (tests/test_store_immutable.py). Đổi mô hình, ngưỡng hay luật hybrid
phải ra phiên bản mới, không sửa phiên bản cũ.

Quy tắc băm: file văn bản (.json, .md, .csv, .txt) đổi CRLF thành LF rồi mới băm, vì repo checkout trên Windows
với core.autocrlf=true còn CI và image Linux thì không; cùng nội dung phải cho cùng mã băm. File nhị phân
(.joblib) băm nguyên byte.

manifest_sha256 là mã băm của chính MANIFEST.json theo cùng quy tắc, là định danh của cả gói: ghi vào
model_versions.manifest_sha256 (tools/register_model.py) và trả ở /health.

Chạy (trong ml/):
  python -m src.manifest models/maintai-ml-xxxxxxxx                      kiểm tra; mã thoát 1 nếu lệch
  python -m src.manifest models/maintai-ml-xxxxxxxx --seal --note "..."  niêm phong thư mục chưa có manifest
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

from . import config

MANIFEST_FILE = "MANIFEST.json"
FORMAT = 1
TEXT_SUFFIXES = frozenset({".json", ".md", ".csv", ".txt"})
HASH_RULE = "sha256; file .json .md .csv .txt đổi CRLF thành LF trước khi băm, file khác băm nguyên byte"


class ManifestError(RuntimeError):
    """Không niêm phong được thư mục phiên bản."""


def file_sha256(path: Path) -> str:
    data = Path(path).read_bytes()
    if Path(path).suffix.lower() in TEXT_SUFFIXES:
        data = data.replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def _read_json(path: Path) -> dict | None:
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def _entries(d: Path) -> tuple[dict[str, str], list[str]]:
    """(mã băm từng file trừ MANIFEST.json, tên các thư mục con). Thư mục phiên bản không được có thư mục con."""
    files, dirs = {}, []
    for p in sorted(d.iterdir(), key=lambda p: p.name):
        if p.is_dir():
            dirs.append(p.name)
        elif p.name != MANIFEST_FILE:
            files[p.name] = file_sha256(p)
    return files, dirs


def provenance(d: Path, serve_lock: Path | None = None) -> dict:
    """Nguồn gốc của phiên bản, lấy từ các file đã có trong thư mục: dữ liệu, cách chia, code, môi trường, policy, hybrid.

    serve_lock: file khóa môi trường phục vụ đi cùng phiên bản; None khi niêm phong bổ sung, vì file khóa hiện tại
    không chắc là file lúc train.
    """
    card = _read_json(d / "model_card.json") or {}
    ev = (_read_json(d / "evaluation.json") or {}).get("provenance", {})
    policy = _read_json(d / "policy.json") or {}
    hy = _read_json(d / "hybrid.json") or {}
    return {
        "training_data_sha256": card.get("training_data_sha256") or ev.get("data_sha256"),
        "dataset_id": card.get("dataset_id") or ev.get("dataset_id"),
        "split_source": card.get("split_source") or ev.get("split_source"),
        "code": card.get("code"),
        "python": card.get("python_version"),
        "sklearn": card.get("sklearn_version"),
        "serve_lock_sha256": file_sha256(serve_lock) if serve_lock else None,
        "policy_version": policy.get("policy_version"),
        "hybrid_version": hy.get("hybrid_version"),
    }


def build(d: Path, *, prov: dict, note: str | None = None) -> dict:
    d = Path(d)
    files, dirs = _entries(d)
    if dirs:
        raise ManifestError(f"{d.name} có thư mục con {dirs}: thư mục phiên bản chỉ chứa file")
    card = _read_json(d / "model_card.json")
    if card is None:
        raise ManifestError(f"{d.name} không có model_card.json")
    out = {"format": FORMAT, "model_version": card["model_version"], "sealed_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
           "hash_rule": HASH_RULE, "files": files, "provenance": prov}
    if note:
        out["note"] = note
    return out


def write(d: Path, manifest: dict) -> Path:
    path = Path(d) / MANIFEST_FILE
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return path


def seal(d: Path, *, note: str | None = None, serve_lock: Path | None = None) -> dict:
    """Ghi MANIFEST.json cho thư mục chưa niêm phong. Thư mục đã niêm phong thì từ chối: niêm phong là một lần."""
    d = Path(d)
    if (d / MANIFEST_FILE).exists():
        raise ManifestError(f"{d.name} đã niêm phong; phiên bản đã niêm phong không được sửa")
    m = build(d, prov=provenance(d, serve_lock), note=note)
    write(d, m)
    return m


def load(d: Path) -> dict | None:
    return _read_json(Path(d) / MANIFEST_FILE)


def manifest_sha256(d: Path) -> str:
    return file_sha256(Path(d) / MANIFEST_FILE)


def problems(d: Path) -> list[str]:
    """Các điểm lệch giữa thư mục và manifest của nó; danh sách rỗng nghĩa là thư mục còn nguyên như lúc niêm phong."""
    d = Path(d)
    m = load(d)
    if m is None:
        return [f"{d.name} chưa niêm phong: thiếu {MANIFEST_FILE}"]
    expected = m.get("files") or {}
    actual, dirs = _entries(d)
    out = []
    for name, sha in expected.items():
        if name not in actual:
            out.append(f"thiếu {name}")
        elif actual[name] != sha:
            out.append(f"{name} đã bị sửa sau khi niêm phong (sha256 {actual[name][:12]}…, manifest {sha[:12]}…)")
    out += [f"{name} được thêm sau khi niêm phong" for name in sorted(set(actual) - set(expected))]
    out += [f"thư mục con {name} không được phép" for name in dirs]
    card = _read_json(d / "model_card.json") or {}
    if card.get("model_version") != m.get("model_version"):
        out.append(f"manifest của {m.get('model_version')} nhưng model_card ghi {card.get('model_version')}")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Kiểm tra hoặc niêm phong thư mục phiên bản mô hình")
    ap.add_argument("version_dir", type=Path)
    ap.add_argument("--seal", action="store_true", help="ghi MANIFEST.json cho thư mục chưa niêm phong")
    ap.add_argument("--note", help="ghi chú khi niêm phong, ví dụ lịch sử sửa đổi trước khi có manifest")
    ap.add_argument("--serve-lock", type=Path, help=f"file khóa môi trường phục vụ (mặc định khi niêm phong mới: "
                                                     f"{(config.PROJECT_DIR / 'requirements-serve.lock').name})")
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    if a.seal:
        m = seal(a.version_dir, note=a.note, serve_lock=a.serve_lock)
        print(f"đã niêm phong {m['model_version']}: {len(m['files'])} file, manifest {manifest_sha256(a.version_dir)}")
        return 0
    found = problems(a.version_dir)
    for p in found:
        print(f"LỆCH  {p}")
    if not found:
        print(f"OK  {a.version_dir.name}  manifest {manifest_sha256(a.version_dir)}")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
