"""Sổ đăng ký dataset (Ch. 24, G45): dữ liệu đã đăng ký không được sửa, mọi phiên bản mô hình truy được dataset."""
import json
import re
from pathlib import Path

import pytest

from src import config, datasets, manifest
from src.predict import active_models_dir

DATA_DIR = config.PROJECT_DIR / "data"
REPO = config.PROJECT_DIR.parent


def test_registered_files_are_unchanged():
    """CI đỏ khi PR sửa nội dung một file dữ liệu đã đăng ký: dữ liệu mới phải là dataset mới."""
    assert datasets.problems() == []


def test_training_data_and_served_model_are_registered():
    entry = datasets.lookup(config.DATA_PATH)
    assert entry and entry["kind"] == "reference" and entry["license"]
    # Mã băm lúc train lấy từ manifest: model card của b0f0d488 có trước khi có trường này
    trained_on = manifest.load(active_models_dir())["provenance"]["training_data_sha256"]
    assert datasets.by_sha(trained_on) == entry, "mô hình đang phục vụ phải train trên dataset đã đăng ký"


def test_datasheet_describes_every_dataset():
    sheet = (DATA_DIR / "DATASHEET.md").read_text(encoding="utf-8")
    missing = [d["dataset_id"] for d in datasets.load() if d["dataset_id"] not in sheet]
    assert not missing, f"thêm mục cho {missing} vào data/DATASHEET.md"


def test_git_keeps_data_bytes():
    """Mã băm là của nguyên byte: Git không được đổi CRLF/LF của file dữ liệu khi checkout."""
    attrs = (REPO / ".gitattributes").read_text(encoding="utf-8")
    assert re.search(r"^ml/data/\*\.csv -text$", attrs, re.M)


class TestRegister:
    @pytest.fixture
    def csv(self, tmp_path):
        path = tmp_path / "x.csv"
        path.write_bytes(b"a,b\n1,2\n3,4\n")
        return path

    def _register(self, path, **kw):
        return datasets.register(path, name="x", source="s", license="l", description="d",
                                 registry=path.parent / "datasets.json", root=path.parent, **kw)

    def test_id_is_name_and_content_hash(self, csv):
        e = self._register(csv)
        assert e["dataset_id"] == "x-" + datasets.file_sha256(csv)[:8]
        assert (e["n_rows"], e["columns"], e["path"]) == (2, ["a", "b"], "x.csv")
        assert datasets.lookup(csv, csv.parent / "datasets.json") == e

    def test_same_content_cannot_register_twice(self, csv):
        self._register(csv)
        other = csv.parent / "y.csv"
        other.write_bytes(csv.read_bytes())
        with pytest.raises(datasets.DatasetError, match="đã đăng ký"):
            self._register(other)

    @pytest.mark.parametrize("change, message", [
        (lambda p: p.write_bytes(p.read_bytes() + b"5,6\n"), "đã bị sửa"),
        (lambda p: p.write_bytes(p.read_bytes().replace(b"\n", b"\r\n")), "đã bị sửa"),
        (lambda p: p.unlink(), "thiếu file"),
    ], ids=["them-dong", "doi-crlf", "xoa-file"])
    def test_changed_file_is_reported(self, csv, change, message):
        self._register(csv)
        change(csv)
        found = datasets.problems(csv.parent / "datasets.json", csv.parent)
        assert len(found) == 1 and message in found[0]

    def test_require_names_unregistered_file(self, csv):
        with pytest.raises(datasets.DatasetError, match="chưa đăng ký"):
            datasets.require(csv, csv.parent / "datasets.json")

    def test_file_outside_repo_is_refused(self, csv, tmp_path):
        with pytest.raises(datasets.DatasetError, match="nằm ngoài"):
            datasets.register(csv, name="x", source="s", license="l", description="d",
                              registry=tmp_path / "datasets.json", root=tmp_path / "repo")


def test_cli_exit_codes(monkeypatch, tmp_path, capsys):
    assert datasets.main([]) == 0
    reg = tmp_path / "datasets.json"
    Path(reg).write_text(json.dumps({"format": 1, "datasets": [{
        "dataset_id": "x-00000000", "name": "x", "kind": "reference", "path": "x.csv", "sha256": "0" * 64}]}),
        encoding="utf-8")
    monkeypatch.setattr(config, "DATASETS_PATH", reg)
    monkeypatch.setattr(config, "PROJECT_DIR", tmp_path)
    assert datasets.main([]) == 1
    assert "thiếu file" in capsys.readouterr().out
