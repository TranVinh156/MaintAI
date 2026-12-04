"""tools/register_model.py: SQL đăng ký sinh từ gói đã niêm phong, không từ file đang có trong repo (Ch. 24).

SQL được chạy thật trên PostgreSQL ở các bậc khác: khối --seed qua deploy/migrate.sh trong backend IT và
qa/db; ở đây kiểm nội dung sinh ra và các điều kiện từ chối.
"""
import importlib.util
import json
import shutil

import pytest

from src import config, hybrid, manifest
from src.predict import active_models_dir
from src.rules import rules_version

spec = importlib.util.spec_from_file_location("register_model", config.PROJECT_DIR / "tools" / "register_model.py")
rm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rm)

ARGS = {"by": "ml.binh", "approved_by": "admin", "reason": "thử"}


@pytest.fixture
def copy(tmp_path):
    d = tmp_path / active_models_dir().name
    shutil.copytree(active_models_dir(), d)
    return d


def _reseal(d):
    (d / manifest.MANIFEST_FILE).unlink()
    manifest.seal(d)


class TestPromoteSql:
    def test_registers_model_policy_and_decision_in_one_transaction(self, card, policy):
        sql = rm.build_sql(active_models_dir(), **ARGS)
        hy = hybrid.load(active_models_dir())
        assert sql.startswith("BEGIN;") and sql.rstrip().endswith("COMMIT;")
        assert manifest.manifest_sha256(active_models_dir()) in sql
        assert f"'{hy['hybrid_version']}', '{policy['policy_version']}', '{card['model_version']}'" in sql
        assert f"'{rules_version()}'" in sql
        # đổi phiên bản: retire quyết định khác TRƯỚC khi kích hoạt quyết định này (một quyết định active)
        retire = sql.index("UPDATE decision_versions SET status = 'retired'")
        activate = sql.index("UPDATE decision_versions SET status = 'active'")
        assert retire < activate

    def test_data_hash_comes_from_manifest_not_current_file(self, monkeypatch, tmp_path):
        other = tmp_path / "other.csv"
        other.write_text("UDI\n1\n", encoding="utf-8")
        monkeypatch.setattr(config, "DATA_PATH", other)
        sql = rm.build_sql(active_models_dir(), **ARGS)
        assert manifest.load(active_models_dir())["provenance"]["training_data_sha256"] in sql

    def test_version_without_hybrid_retires_every_decision(self, copy):
        (copy / hybrid.HYBRID_FILE).unlink()
        _reseal(copy)
        sql = rm.build_sql(copy, **ARGS)
        assert "INSERT INTO decision_versions" not in sql
        assert "UPDATE decision_versions SET status = 'retired' WHERE status = 'active';" in sql

    def test_four_eyes(self):
        with pytest.raises(SystemExit, match="bốn mắt"):
            rm.build_sql(active_models_dir(), by="admin", approved_by="admin", reason="x")

    def test_refuses_package_that_breaks_its_seal(self, copy):
        (copy / "policy.json").write_text("{}", encoding="utf-8")
        with pytest.raises(SystemExit, match="niêm phong"):
            rm.build_sql(copy, **ARGS)

    def test_refuses_decision_chosen_under_other_rules(self, monkeypatch):
        """Backend áp quyết định bằng luật hiện tại; luật đã đổi thì cổng TWF cũ không còn đúng nghĩa."""
        monkeypatch.setitem(config.RULES, "TWF_wear_min", (190, 240))
        with pytest.raises(SystemExit, match="tham số luật"):
            rm.build_sql(active_models_dir(), **ARGS)

    def test_refuses_policy_of_other_model(self, copy):
        p = json.loads((copy / "policy.json").read_text(encoding="utf-8"))
        p["derived_from"]["model_version"] = "maintai-ml-00000000"
        (copy / "policy.json").write_text(json.dumps(p), encoding="utf-8")
        _reseal(copy)
        with pytest.raises(SystemExit, match="không thuộc"):
            rm.build_sql(copy, **ARGS)


class TestSeedBlock:
    def test_seed_block_never_switches_versions(self):
        block = rm.build_seed_sql(active_models_dir())
        assert "UPDATE" not in block.replace("DO UPDATE SET manifest_sha256", "")
        assert block.startswith(rm.SEED_BEGIN.format(version=active_models_dir().name))
        assert block.rstrip().endswith(rm.SEED_END)

    def test_write_seed_replaces_block_and_keeps_crlf(self, tmp_path):
        seed = tmp_path / "seed.sql"
        old = rm.SEED_BEGIN.format(version="maintai-ml-00000000") + "\nSELECT 1;\n" + rm.SEED_END + "\n"
        seed.write_bytes(("-- đầu\n" + old + "-- cuối\n").replace("\n", "\r\n").encode("utf-8"))
        block = rm.build_seed_sql(active_models_dir())
        rm.write_seed(seed, block)
        raw = seed.read_bytes().decode("utf-8")
        assert raw.startswith("-- đầu\r\n") and raw.endswith("-- cuối\r\n") and "\n" not in raw.replace("\r\n", "")
        assert rm.seed_block_in(raw) == block

    def test_write_seed_needs_existing_block(self, tmp_path):
        seed = tmp_path / "seed.sql"
        seed.write_text("SELECT 1;\n", encoding="utf-8")
        with pytest.raises(SystemExit, match="chưa có khối"):
            rm.write_seed(seed, rm.build_seed_sql(active_models_dir()))
