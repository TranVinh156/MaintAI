"""Kho mô hình bất biến (Ch. 24): mọi thư mục phiên bản khớp niêm phong MANIFEST.json của nó (src/manifest.py).

Test này là chốt CI cho quy tắc "đã niêm phong thì không sửa": PR nào thêm, xóa hay đổi một file trong
ml/models/<phiên bản>/ đều đỏ ở đây, trước khi tới bước dịch vụ từ chối khởi động. Đổi mô hình, ngưỡng hay
luật hybrid phải ra phiên bản mới qua src.pipeline.
"""
import json
import shutil

import pytest

from src import config, manifest, registry


def _version_dirs():
    return sorted(p for p in config.MODELS_DIR.iterdir() if p.is_dir() and (p / "model_card.json").is_file())


@pytest.mark.parametrize("version_dir", _version_dirs(), ids=lambda p: p.name)
def test_every_version_in_store_is_sealed_and_intact(version_dir):
    assert manifest.problems(version_dir) == []


def test_current_version_passes_startup_check():
    d, _source = registry.resolve(config.MODELS_DIR, None)
    m = registry.verify(d)
    assert m["model_version"] == d.name
    assert m["provenance"]["training_data_sha256"], "manifest phải ghi dữ liệu đã train"


@pytest.fixture
def sealed(tmp_path):
    """Bản sao phiên bản đang dùng, niêm phong lại trong thư mục tạm."""
    d = tmp_path / "v"
    shutil.copytree(registry.resolve(config.MODELS_DIR, None)[0], d)
    return d


class TestDetectsChanges:
    def test_untouched_copy_is_clean(self, sealed):
        assert manifest.problems(sealed) == []

    def test_line_endings_do_not_change_hash(self, sealed):
        """Checkout Windows (CRLF) và Linux (LF) phải cùng mã băm, nếu không CI và image sẽ báo lệch giả."""
        for name in ("model_card.json", "policy.json", "evaluation.md"):
            text = (sealed / name).read_bytes().replace(b"\r\n", b"\n")
            (sealed / name).write_bytes(text.replace(b"\n", b"\r\n"))
        assert manifest.problems(sealed) == []

    def test_modified_file(self, sealed):
        policy = json.loads((sealed / "policy.json").read_text(encoding="utf-8"))
        policy["thresholds"]["alert"] = 0.9
        (sealed / "policy.json").write_text(json.dumps(policy), encoding="utf-8")
        assert any("policy.json đã bị sửa" in p for p in manifest.problems(sealed))

    def test_added_file(self, sealed):
        (sealed / "notes.txt").write_text("x", encoding="utf-8")
        assert manifest.problems(sealed) == ["notes.txt được thêm sau khi niêm phong"]

    def test_removed_file(self, sealed):
        (sealed / "hybrid.json").unlink()
        assert manifest.problems(sealed) == ["thiếu hybrid.json"]

    def test_subdirectory(self, sealed):
        (sealed / "reports").mkdir()
        assert manifest.problems(sealed) == ["thư mục con reports không được phép"]

    def test_unsealed(self, sealed):
        (sealed / manifest.MANIFEST_FILE).unlink()
        assert "chưa niêm phong" in manifest.problems(sealed)[0]

    def test_manifest_of_other_version(self, sealed):
        m = manifest.load(sealed)
        m["model_version"] = "maintai-ml-00000000"
        manifest.write(sealed, m)
        assert any("model_card ghi" in p for p in manifest.problems(sealed))


class TestSeal:
    def test_seal_is_one_time(self, sealed):
        with pytest.raises(manifest.ManifestError, match="đã niêm phong"):
            manifest.seal(sealed)

    def test_seal_records_files_and_provenance(self, sealed):
        (sealed / manifest.MANIFEST_FILE).unlink()
        m = manifest.seal(sealed, note="thử", serve_lock=config.PROJECT_DIR / "requirements-serve.lock")
        card = json.loads((sealed / "model_card.json").read_text(encoding="utf-8"))
        policy = json.loads((sealed / "policy.json").read_text(encoding="utf-8"))
        assert set(m["files"]) == {p.name for p in sealed.iterdir()} - {manifest.MANIFEST_FILE}
        assert m["model_version"] == card["model_version"] and m["note"] == "thử"
        assert m["provenance"]["policy_version"] == policy["policy_version"]
        assert len(m["provenance"]["serve_lock_sha256"]) == 64

    def test_seal_rejects_subdirectories(self, sealed):
        (sealed / manifest.MANIFEST_FILE).unlink()
        (sealed / "reports").mkdir()
        with pytest.raises(manifest.ManifestError, match="thư mục con"):
            manifest.seal(sealed)

    def test_cli_exit_codes(self, sealed, capsys):
        assert manifest.main([str(sealed)]) == 0
        (sealed / "extra.json").write_text("{}", encoding="utf-8")
        assert manifest.main([str(sealed)]) == 1
        assert "extra.json" in capsys.readouterr().out
