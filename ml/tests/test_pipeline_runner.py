"""Lệnh python -m src.pipeline (Ch. 11, Ch. 17; việc A1 đến A4, D1).

- Chạy hết trên dữ liệu nhỏ: đủ 5 bước, đóng gói vào kho tạm, nhật ký đầy đủ, --promote đổi registry.
- Mỗi bước lỗi (stub): pipeline dừng đúng bước đó, không đóng gói gì, nhật ký ghi rõ.
- Từng bước riêng: data contract của dữ liệu train, cổng phát hành, đóng gói không ghi đè.
"""
import json
import shutil

import pandas as pd
import pytest

from src import config, datasets, manifest, model_card, pipeline, registry
from src.data import load_raw
from src.predict import active_models_dir

SMALL_NORMALS = 2700   # cùng mọi ca hỏng: khoảng 3.000 dòng, tỉ lệ hỏng khoảng 11%


def _make_store(root):
    current = active_models_dir()
    shutil.copytree(current, root / current.name)
    (root / registry.REGISTRY_FILE).write_text(json.dumps({"current": current.name}), encoding="utf-8")
    return root


@pytest.fixture
def store(tmp_path):
    """Kho tạm có phiên bản hiện tại làm 'current', để thấy pipeline không làm hỏng phiên bản cũ."""
    return _make_store(tmp_path / "models")


@pytest.fixture(scope="module")
def small_data(tmp_path_factory):
    raw = load_raw()
    normals = raw[raw[config.TARGET] == 0].sample(SMALL_NORMALS, random_state=0)
    path = tmp_path_factory.mktemp("data") / "small.csv"
    pd.concat([raw[raw[config.TARGET] == 1], normals]).sort_values("UDI").to_csv(path, index=False)
    return path


@pytest.fixture(scope="module")
def small_registry(small_data):
    """Sổ dataset tạm có đăng ký small.csv: pipeline chỉ train trên dữ liệu đã đăng ký."""
    reg = small_data.parent / "datasets.json"
    datasets.register(small_data, name="ai4i-small", source="test", license="test", description="test",
                      registry=reg, root=small_data.parent)
    return reg


def _stages(log):
    return {s["stage"]: s for s in log["stages"]}


@pytest.mark.slow   # hai lần chạy pipeline đầy đủ, khoảng 15 giây
class TestFullRun:
    @pytest.fixture(scope="class")
    def full_run(self, small_data, small_registry, tmp_path_factory):
        tmp = tmp_path_factory.mktemp("full")
        store = _make_store(tmp / "models")
        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(config, "DATA_PATH", small_data)
            mp.setattr(config, "DATASETS_PATH", small_registry)
            mp.setattr(config, "REPORTS_DIR", tmp / "reports")
            mp.setattr(model_card, "OUT", tmp / "MODEL_CARD.md")
            # Dữ liệu nhỏ không nhằm đạt mục tiêu chất lượng; cổng được kiểm riêng ở TestGate
            mp.setattr(config, "TARGET_RECALL", 0.0)
            mp.setattr(config, "TARGET_PRECISION", 0.0)
            log = pipeline.run(models_root=store, runs_root=tmp / "runs", n_boot=20, promote_new=True)
            again = pipeline.run(models_root=store, runs_root=tmp / "runs", n_boot=20)
        return log, store, tmp, again

    def test_all_stages_ok_in_order(self, full_run):
        log, _store, _tmp, _again = full_run
        assert log["status"] == "ok", log
        assert [s["stage"] for s in log["stages"]] == list(pipeline.STAGES)
        assert all(s["status"] == "ok" and s["seconds"] >= 0 for s in log["stages"])

    def test_packages_new_version_and_keeps_old(self, full_run):
        log, store, _tmp, _again = full_run
        new = store / log["model_version"]
        assert registry.resolve(store, log["model_version"])[0] == new
        assert (new / "evaluation.json").is_file()
        assert active_models_dir().name in registry.available(store), "phiên bản cũ phải còn để rollback"

    def test_new_version_is_sealed_with_lineage(self, full_run):
        """Gói mới niêm phong ngay khi đóng gói và mang theo nhật ký lần chạy đã tạo ra nó (Ch. 24)."""
        log, store, _tmp, _again = full_run
        new = store / log["model_version"]
        assert manifest.problems(new) == []
        m = manifest.load(new)
        assert {"lineage.json", "binary_model.joblib", "policy.json", "hybrid.json"} <= set(m["files"])
        assert m["provenance"]["training_data_sha256"] == _stages(log)["validate_data"]["output"]["data_sha256"]
        assert m["provenance"]["serve_lock_sha256"] == manifest.file_sha256(pipeline.SERVE_LOCK)
        lineage = json.loads((new / pipeline.LINEAGE_FILE).read_text(encoding="utf-8"))
        assert lineage["run_id"] == log["run_id"]
        assert [s["stage"] for s in lineage["stages"]] == ["validate_data", "train", "evaluate", "gate"]
        assert lineage["data"]["data_sha256"] == m["provenance"]["training_data_sha256"]
        # Gói mới truy được dataset đã đăng ký: provenance, lineage và model card cùng một dataset_id
        dataset_id = _stages(log)["validate_data"]["output"]["dataset_id"]
        assert dataset_id.startswith("ai4i-small-")
        assert m["provenance"]["dataset_id"] == lineage["data"]["dataset_id"] == dataset_id

    def test_promote_moves_pointer_and_writes_docs(self, full_run):
        log, store, tmp, _again = full_run
        reg = json.loads((store / registry.REGISTRY_FILE).read_text(encoding="utf-8"))
        assert reg == {"current": log["model_version"], "previous": active_models_dir().name}
        report = json.loads((tmp / "reports" / "evaluation.json").read_text(encoding="utf-8"))
        assert report["model_version"] == log["model_version"]
        assert log["model_version"] in (tmp / "MODEL_CARD.md").read_text(encoding="utf-8")

    def test_run_log_written(self, full_run):
        log, _store, tmp, _again = full_run
        saved = json.loads((tmp / "runs" / log["run_id"] / "run.json").read_text(encoding="utf-8"))
        assert saved["status"] == "ok" and saved["model_version"] == log["model_version"]
        assert {"commit", "dirty"} <= set(saved["code"])
        assert (tmp / "runs" / log["run_id"] / "data_report.json").is_file()

    def test_rerun_same_inputs_reuses_version(self, full_run):
        """Chạy lại cùng dữ liệu, cùng máy: cùng phiên bản, mô hình giống hệt nên kho giữ nguyên."""
        log, _store, _tmp, again = full_run
        assert again["status"] == "ok" and again["model_version"] == log["model_version"]
        assert _stages(again)["package"]["output"]["already_in_store"] is True


class TestStopsAtFailingStage:
    @pytest.mark.parametrize("failing", pipeline.STAGES)
    def test_failure_stops_pipeline_and_packages_nothing(self, failing, store, tmp_path, monkeypatch):
        ran = []

        def ok(name):
            def f(ctx):
                ran.append(name)
                return {}
            return f

        def boom(ctx):
            ran.append(failing)
            raise pipeline.StageFailed(f"giả lập lỗi ở {failing}", {"why": "stub"})

        before = sorted(p.name for p in store.iterdir())
        stubs = {name: (boom if name == failing else ok(name)) for name in pipeline.STAGES}
        monkeypatch.setattr(pipeline, "STAGE_FUNCS", stubs)
        log = pipeline.run(models_root=store, runs_root=tmp_path / "runs")

        assert ran == list(pipeline.STAGES[: pipeline.STAGES.index(failing) + 1])
        assert log["status"] == "failed" and log["failed_stage"] == failing
        assert log["stages"][-1] == {**log["stages"][-1], "stage": failing, "status": "failed", "details": {"why": "stub"}}
        assert sorted(p.name for p in store.iterdir()) == before, "bước lỗi không được làm đổi kho"
        saved = json.loads((tmp_path / "runs" / log["run_id"] / "run.json").read_text(encoding="utf-8"))
        assert saved["failed_stage"] == failing

    def test_unexpected_exception_is_recorded(self, store, tmp_path, monkeypatch):
        def crash(ctx):
            raise KeyError("cột lạ")
        monkeypatch.setitem(pipeline.STAGE_FUNCS, "validate_data", crash)
        log = pipeline.run(models_root=store, runs_root=tmp_path / "runs")
        assert log["failed_stage"] == "validate_data" and log["stages"][0]["status"] == "error"
        assert "KeyError" in log["stages"][0]["error"] and "traceback" in log["stages"][0]

    def test_cli_exit_code(self, store, tmp_path, monkeypatch):
        monkeypatch.setattr(config, "RUNS_DIR", tmp_path / "runs")
        monkeypatch.setattr(config, "MODELS_DIR", store)

        def boom(ctx):
            raise pipeline.StageFailed("dữ liệu hỏng")
        monkeypatch.setitem(pipeline.STAGE_FUNCS, "validate_data", boom)
        assert pipeline.main([]) == 1


class TestDataContract:
    def test_current_dataset_passes(self, raw):
        report = pipeline.check_training_data(raw)
        assert report["errors"] == [] and report["n_failures"] == 339

    @pytest.mark.parametrize("corrupt, expected", [
        (lambda d: d.assign(**{"Air temperature [K]": d["Air temperature [K]"].where(d.index != 5, 400.0)}), "data contract"),
        (lambda d: d.assign(**{"Torque [Nm]": d["Torque [Nm]"].where(d.index != 7, None)}), "data contract"),
        (lambda d: d.assign(**{"Type": d["Type"].where(d.index != 9, "X")}), "data contract"),
        (lambda d: d.assign(TWF=d["TWF"].where(d.index != 3, 2)), "nhãn TWF"),
        (lambda d: d.assign(UDI=d["UDI"].where(d.index != 1, 1)), "UDI trùng"),
        (lambda d: d.drop(columns=["Tool wear [min]"]), "thiếu cột"),
        (lambda d: pd.concat([d[d[config.TARGET] == 0].head(2000), d[d[config.TARGET] == 1].head(50)]), "ca hỏng"),
        (lambda d: pd.concat([d[d[config.TARGET] == 1], d[d[config.TARGET] == 0].head(400)]), "tỉ lệ hỏng"),
    ])
    def test_violations_are_reported(self, raw, corrupt, expected):
        report = pipeline.check_training_data(corrupt(raw.copy()))
        assert any(expected in e for e in report["errors"]), report["errors"]

    def test_bad_rows_listed_with_udi(self, raw):
        bad = raw.copy()
        bad.loc[bad.index[:30], "Rotational speed [rpm]"] = 99999
        report = pipeline.check_training_data(bad)
        assert report["n_bad_rows"] == 30 and len(report["bad_rows"]) == pipeline.MAX_LISTED_ROWS
        assert report["bad_rows"][0]["UDI"] == int(raw["UDI"].iloc[0])

    def test_stage_stops_on_violation(self, raw, tmp_path, monkeypatch):
        bad = raw.copy()
        bad.loc[bad.index[0], "Air temperature [K]"] = 400.0
        path = tmp_path / "bad.csv"
        bad.to_csv(path, index=False)
        monkeypatch.setattr(config, "DATA_PATH", path)
        ctx = pipeline.Context(run_dir=tmp_path, models_root=tmp_path / "models")
        with pytest.raises(pipeline.StageFailed, match="data contract") as e:
            pipeline.stage_validate_data(ctx)
        assert e.value.details["bad_rows"][0]["UDI"] == int(raw["UDI"].iloc[0])
        assert json.loads((tmp_path / "data_report.json").read_text(encoding="utf-8"))["n_bad_rows"] == 1

    def test_unregistered_data_stops_before_training(self, small_data, tmp_path, monkeypatch):
        """Dữ liệu đúng contract nhưng chưa đăng ký thì không train: mọi phiên bản phải truy được dataset (Ch. 24)."""
        monkeypatch.setattr(config, "DATA_PATH", small_data)
        monkeypatch.setattr(config, "DATASETS_PATH", tmp_path / "datasets.json")
        ctx = pipeline.Context(run_dir=tmp_path, models_root=tmp_path / "models")
        with pytest.raises(pipeline.StageFailed, match="chưa đăng ký"):
            pipeline.stage_validate_data(ctx)
        report = json.loads((tmp_path / "data_report.json").read_text(encoding="utf-8"))
        assert report["dataset_id"] is None and report["errors"] == []

    def test_registered_data_reports_dataset_id(self, tmp_path):
        ctx = pipeline.Context(run_dir=tmp_path, models_root=tmp_path / "models")
        out = pipeline.stage_validate_data(ctx)
        assert out["dataset_id"] == datasets.lookup(config.DATA_PATH)["dataset_id"]


class TestGate:
    @staticmethod
    def _eval(version, recall, precision):
        return {"model_version": version, "test": {"ml": {"recall": recall, "precision": precision}}}

    def test_passes_targets(self):
        out = pipeline.release_gate({"model_version": "v"}, self._eval("v", 0.87, 0.57))
        assert all(c["ok"] for c in out["checks"].values())

    @pytest.mark.parametrize("recall, precision, which", [(0.80, 0.60, "recall"), (0.90, 0.30, "precision")])
    def test_weak_model_is_blocked(self, recall, precision, which):
        with pytest.raises(pipeline.StageFailed, match=which) as e:
            pipeline.release_gate({"model_version": "v"}, self._eval("v", recall, precision))
        assert e.value.details["checks"][which]["ok"] is False

    def test_report_of_other_model_is_blocked(self):
        with pytest.raises(pipeline.StageFailed, match="không phải của ứng viên"):
            pipeline.release_gate({"model_version": "v1"}, self._eval("v2", 0.9, 0.9))

    def test_current_model_would_pass(self, card, evaluation):
        pipeline.release_gate(card, evaluation)


class TestPackage:
    @pytest.fixture
    def candidate(self, tmp_path):
        cand = tmp_path / "candidate"
        shutil.copytree(active_models_dir(), cand)
        (cand / "reports").mkdir()
        for name in ("evaluation.json", "evaluation.md"):
            shutil.move(cand / name, cand / "reports" / name)
        return cand

    def test_never_overwrites_same_version(self, candidate, store):
        """Cùng tên phiên bản, file mô hình khác: như khi train lại ở máy khác. Bản trong kho giữ nguyên."""
        stored = store / active_models_dir().name / "binary_model.joblib"
        before = stored.read_bytes()
        with (candidate / "binary_model.joblib").open("ab") as f:
            f.write(b"khac")
        dst, status = pipeline.package(candidate, candidate / "reports", store)
        assert status == "kept_existing" and dst == stored.parent and stored.read_bytes() == before

    def test_identical_model_is_reused(self, candidate, store):
        dst, status = pipeline.package(candidate, candidate / "reports", store)
        assert status == "identical" and dst == store / active_models_dir().name

    def test_promote_existing_version_uses_its_own_report(self, candidate, store, tmp_path, monkeypatch):
        monkeypatch.setattr(model_card, "OUT", tmp_path / "MODEL_CARD.md")
        dst = store / active_models_dir().name
        out = pipeline.promote(dst, store, tmp_path / "reports", None)
        assert out["current"] == dst.name
        assert (tmp_path / "reports" / "evaluation.json").read_bytes() == (dst / "evaluation.json").read_bytes()

    def test_new_version_written_atomically(self, candidate, tmp_path):
        root = tmp_path / "empty-store"
        dst, status = pipeline.package(candidate, candidate / "reports", root)
        assert status == "new" and sorted(p.name for p in root.iterdir()) == [dst.name]
        assert {p.name for p in dst.iterdir()} == {*registry.ARTIFACTS, *registry.OPTIONAL_ARTIFACTS,
                                                   "evaluation.json", "evaluation.md", manifest.MANIFEST_FILE}
        assert manifest.problems(dst) == []

    def test_tampered_store_version_stops_packaging(self, candidate, store):
        """Kho có phiên bản cùng tên nhưng bị sửa sau niêm phong: dừng, không coi là 'đã có'."""
        (store / active_models_dir().name / "evaluation.md").write_text("sửa tay", encoding="utf-8")
        with pytest.raises(registry.ModelVersionError, match="niêm phong"):
            pipeline.package(candidate, candidate / "reports", store)
