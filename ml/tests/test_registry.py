"""Chọn phiên bản mô hình khi triển khai và rollback (Ch. 10, Ch. 24), xem src/registry.py.

Kho giả dựng trong thư mục tạm từ artifact thật: một phiên bản "mới" và một phiên bản "cũ" chỉ khác
tên phiên bản trong model_card, mỗi phiên bản được niêm phong như pipeline làm. Đủ để kiểm việc chọn thư mục
và kiểm niêm phong khi khởi động mà không phải train lại.
"""
import json
import shutil

import pytest
from fastapi.testclient import TestClient

import serve
from src import config, manifest, predict, registry

OLD, NEW = "maintai-ml-0000000a", "maintai-ml-0000000b"


def _copy_version(src, dst, version):
    dst.mkdir(parents=True)
    for name in registry.ARTIFACTS:
        shutil.copy(src / name, dst / name)
    card = json.loads((dst / "model_card.json").read_text(encoding="utf-8"))
    card["model_version"] = version
    (dst / "model_card.json").write_text(json.dumps(card), encoding="utf-8")
    manifest.seal(dst)


@pytest.fixture
def store(tmp_path):
    """Kho có hai phiên bản, registry trỏ tới phiên bản mới."""
    root = tmp_path / "models"
    _copy_version(predict.active_models_dir(), root / OLD, OLD)
    _copy_version(predict.active_models_dir(), root / NEW, NEW)
    (root / registry.REGISTRY_FILE).write_text(json.dumps({"current": NEW}), encoding="utf-8")
    return root


@pytest.fixture
def no_env(monkeypatch):
    monkeypatch.delenv(registry.ENV_VAR, raising=False)


@pytest.fixture
def fresh_cache():
    """Phiên bản được chọn một lần rồi nhớ; test đổi kho phải xóa bộ nhớ trước và sau."""
    predict._active.cache_clear()
    yield
    predict._active.cache_clear()


class TestResolve:
    def test_env_selects_that_version(self, store, monkeypatch):
        monkeypatch.setenv(registry.ENV_VAR, OLD)
        d, source = registry.resolve(store)
        assert d == store / OLD and source == f"env {registry.ENV_VAR}"

    def test_without_env_uses_registry_pointer(self, store, no_env):
        d, source = registry.resolve(store)
        assert d == store / NEW and source == registry.REGISTRY_FILE

    def test_unknown_version_fails_and_lists_available(self, store):
        with pytest.raises(registry.ModelVersionError, match=f"{OLD}.*{NEW}"):
            registry.resolve(store, "maintai-ml-deadbeef")

    def test_folder_name_must_match_model_card(self, store):
        card = store / OLD / "model_card.json"
        card.write_text(json.dumps({"model_version": NEW}), encoding="utf-8")
        with pytest.raises(registry.ModelVersionError, match="không khớp"):
            registry.resolve(store, OLD)

    def test_incomplete_version_fails(self, store):
        (store / OLD / "policy.json").unlink()
        with pytest.raises(registry.ModelVersionError, match="policy.json"):
            registry.resolve(store, OLD)

    def test_registry_without_current_fails(self, store, no_env):
        (store / registry.REGISTRY_FILE).write_text("{}", encoding="utf-8")
        with pytest.raises(registry.ModelVersionError, match="current"):
            registry.resolve(store)

    def test_flat_layout_before_registry(self, card, no_env, tmp_path):
        # Cách bố trí cũ: file đặt thẳng trong models/, chưa có registry.json; vẫn phục vụ được.
        flat = tmp_path / "flat"
        flat.mkdir()
        for name in registry.ARTIFACTS:
            shutil.copy(predict.active_models_dir() / name, flat / name)
        assert registry.resolve(flat) == (flat, "models/ (chưa có registry)")
        assert registry.resolve(flat, card["model_version"])[0] == flat
        assert registry.available(flat) == [card["model_version"]]

    def test_repo_store_points_to_complete_version(self, card, no_env):
        d, source = registry.resolve(config.MODELS_DIR)
        assert source == registry.REGISTRY_FILE and d == config.MODELS_DIR / card["model_version"]

    def test_rollback_is_only_a_pointer_change(self, store, no_env):
        assert registry.resolve(store)[0].name == NEW
        (store / registry.REGISTRY_FILE).write_text(json.dumps({"current": OLD}), encoding="utf-8")
        assert registry.resolve(store)[0].name == OLD
        assert (store / NEW).is_dir(), "rollback không được xóa phiên bản mới"


class TestServiceStartup:
    def test_serves_version_from_env(self, store, monkeypatch, fresh_cache):
        monkeypatch.setattr(config, "MODELS_DIR", store)
        monkeypatch.setenv(registry.ENV_VAR, OLD)
        with TestClient(serve.app) as c:
            health = c.get("/health").json()
            out = c.post("/predict", json={"record": {
                "Type": "L", "Air temperature [K]": 298.1, "Process temperature [K]": 308.6,
                "Rotational speed [rpm]": 1551, "Torque [Nm]": 42.8, "Tool wear [min]": 0}}).json()
        assert health["model_version"] == OLD and health["model_source"] == f"env {registry.ENV_VAR}"
        assert out["model_version"] == OLD

    def test_policy_follows_served_version(self, store, monkeypatch, fresh_cache):
        monkeypatch.setattr(config, "MODELS_DIR", store)
        monkeypatch.setenv(registry.ENV_VAR, OLD)
        policy = json.loads((store / OLD / "policy.json").read_text(encoding="utf-8"))
        policy["policy_version"] = "maintai-policy-0000000a"
        (store / OLD / "policy.json").write_text(json.dumps(policy), encoding="utf-8")
        (store / OLD / manifest.MANIFEST_FILE).unlink()   # đổi policy là ra gói khác: niêm phong lại
        manifest.seal(store / OLD)
        from src.policy import load_policy
        assert load_policy()["policy_version"] == "maintai-policy-0000000a"

    def test_bad_version_refuses_to_start(self, monkeypatch, fresh_cache):
        monkeypatch.setenv(registry.ENV_VAR, "maintai-ml-deadbeef")
        with pytest.raises(registry.ModelVersionError), TestClient(serve.app):
            pass

    def test_health_reports_manifest_of_served_version(self, store, monkeypatch, fresh_cache):
        monkeypatch.setattr(config, "MODELS_DIR", store)
        monkeypatch.setenv(registry.ENV_VAR, OLD)
        with TestClient(serve.app) as c:
            health = c.get("/health").json()
        assert health["manifest_sha256"] == manifest.manifest_sha256(store / OLD)

    @pytest.mark.parametrize("tamper", ["sửa pickle", "thêm file", "xóa manifest"])
    def test_tampered_version_refuses_to_start(self, tamper, store, monkeypatch, fresh_cache):
        """Phiên bản bị sửa sau khi niêm phong thì không được nạp: pickle lạ, file thêm sau (như hybrid.json
        của b0f0d488 ngày 29/11) hay thư mục chưa niêm phong."""
        d = store / OLD
        if tamper == "sửa pickle":
            with (d / "binary_model.joblib").open("ab") as f:
                f.write(b"x")
        elif tamper == "thêm file":
            (d / "hybrid.json").write_text("{}", encoding="utf-8")
        else:
            (d / manifest.MANIFEST_FILE).unlink()
        monkeypatch.setattr(config, "MODELS_DIR", store)
        monkeypatch.setenv(registry.ENV_VAR, OLD)
        with pytest.raises(registry.ModelVersionError, match="niêm phong"), TestClient(serve.app):
            pass

    def test_other_sklearn_refuses_to_load(self, store, monkeypatch):
        import sklearn
        monkeypatch.setattr(sklearn, "__version__", "0.0.1")
        with pytest.raises(registry.ModelVersionError, match="scikit-learn"):
            registry.verify(store / OLD)


def test_reports_dir_is_report_of_current_version(evaluation):
    """reports/ là bản của phiên bản đang dùng; bản lưu kèm phiên bản trong kho phải trùng."""
    stored = json.loads((predict.active_models_dir() / "evaluation.json").read_text(encoding="utf-8"))
    assert stored == evaluation
