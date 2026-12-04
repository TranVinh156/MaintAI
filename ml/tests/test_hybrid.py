"""Hybrid luật và ML (src/hybrid.py): bảng quyết định, cổng TWF, lưới an toàn, endpoint /decide."""
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

import serve
from src import config, hybrid
from src.data import engineer_features
from src.predict import active_models_dir
from src.rules import rule_alert, rule_flags

POLICY = {"policy_version": "maintai-policy-test", "thresholds": {"alert": 0.55, "watch": 0.31}}
CFG = {"hybrid_version": "maintai-hybrid-test", "core_inspect": True, "twf_watch": True, "twf_min_risk": 0.2}
NONE = {"core": False, "hdf": False, "pwf": False, "osf": False, "twf": False}
HDF = {**NONE, "core": True, "hdf": True}
TWF = {**NONE, "twf": True}


@pytest.fixture(scope="module")
def cfg():
    return hybrid.load()


@pytest.fixture(scope="module")
def val_risk(splits, risk):
    return risk(splits.val)


class TestDecisionTable:
    @pytest.mark.parametrize("risk, flags, level, source", [
        (0.90, NONE, "INSPECT", "ML"),        # 1. ML vượt ngưỡng alert
        (0.90, HDF, "INSPECT", "ML"),         #    ML đứng trước luật
        (0.05, HDF, "INSPECT", "RULE"),       # 2. luật lõi nâng ca ML bỏ qua
        (0.40, HDF, "INSPECT", "RULE"),       #    luật lõi đứng trước WATCH của ML
        (0.40, NONE, "WATCH", "ML"),          # 3. ML vượt ngưỡng watch
        (0.40, TWF, "WATCH", "ML"),           #    đã WATCH nhờ ML thì nguồn vẫn là ML
        (0.25, TWF, "WATCH", "RULE_TWF"),     # 4. cửa sổ mòn dao và điểm qua cổng
        (0.10, TWF, "NORMAL", "ML"),          #    dưới cổng thì không lên WATCH
        (0.10, NONE, "NORMAL", "ML"),         # 5. còn lại
    ])
    def test_rows(self, risk, flags, level, source):
        out = hybrid.decide(risk, flags, POLICY, CFG)
        assert (out["alert_level"], out["alert_source"]) == (level, source)
        assert out["policy_version"] == POLICY["policy_version"] and out["hybrid_version"] == CFG["hybrid_version"]

    def test_twf_never_reaches_inspect(self):
        for r in np.linspace(0, POLICY["thresholds"]["alert"] - 1e-6, 50):
            assert hybrid.decide(float(r), TWF, POLICY, CFG)["alert_level"] != "INSPECT"

    @pytest.mark.parametrize("risk", [None, float("nan")])
    def test_invalid_record_is_unreliable(self, risk):
        out = hybrid.decide(risk, None, POLICY, CFG)
        assert (out["alert_level"], out["alert_source"]) == ("UNRELIABLE", "DATA")

    def test_default_config_has_core_rules_only(self):
        d = hybrid.default_config()
        assert d["core_inspect"] and not d["twf_watch"]
        assert hybrid.decide(0.25, TWF, POLICY, d)["alert_level"] == "NORMAL"
        assert hybrid.decide(0.05, HDF, POLICY, d)["alert_level"] == "INSPECT"

    def test_rule_hits_listed(self):
        assert hybrid.decide(0.05, {**HDF, "twf": True}, POLICY, CFG)["rule_hits"] == ["HDF", "TWF"]


class TestSingleAndFrameAgree:
    def test_rule_flags_match_rule_alert(self, splits):
        df = splits.val.head(300)
        frame = rule_alert(df)
        cols = ["Type", *config.VALID_RANGES]
        for (_, row), rec in zip(frame.iterrows(), df[cols].to_dict("records"), strict=True):
            f = rule_flags(rec)
            assert all(f[k] == bool(row[k]) for k in ("core", "hdf", "pwf", "osf", "twf"))

    def test_decide_matches_decide_frame(self, splits, val_risk, policy, cfg):
        df = splits.val
        frame = hybrid.decide_frame(df, val_risk, policy, cfg)
        cols = ["Type", *config.VALID_RANGES]
        for i, rec in enumerate(df[cols].to_dict("records")):
            single = hybrid.decide(float(val_risk[i]), rule_flags(rec), policy, cfg)
            assert (single["alert_level"], single["alert_source"]) == tuple(frame.iloc[i]), i


class TestFit:
    def test_gate_keeps_validation_recall(self, splits, val_risk, policy, card):
        fitted = hybrid.fit(splits.val, val_risk, policy, card["model_version"])
        gates = fitted["derived_from"]["gates"]
        assert fitted["twf_min_risk"] < policy["thresholds"]["watch"]
        assert fitted["derived_from"]["val_recall_inspect_or_watch"] == gates[0]["recall_inspect_or_watch"]
        # cổng cao nhất trong các cổng không làm mất ca hỏng nào
        ok = [g["twf_min_risk"] for g in gates if g["recall_inspect_or_watch"] >= gates[0]["recall_inspect_or_watch"]]
        assert fitted["twf_min_risk"] == max(ok)

    def test_inspect_level_equals_policy_on_validation(self, splits, val_risk, policy, card):
        """Tầng TWF không được đổi mức INSPECT: Recall và Precision INSPECT trên validation giữ như policy."""
        fitted = hybrid.fit(splits.val, val_risk, policy, card["model_version"])
        d, v = fitted["derived_from"], policy["derived_from"]["validation_metrics"]
        assert d["val_recall_inspect"] == pytest.approx(v["val_recall_at_alert"], abs=1e-4)
        assert d["val_precision_inspect"] == pytest.approx(v["val_precision_at_alert"], abs=1e-4)


class TestArtifact:
    def test_hybrid_json_belongs_to_served_version(self, cfg, card, policy):
        assert (active_models_dir() / hybrid.HYBRID_FILE).is_file()
        assert cfg["derived_from"]["model_version"] == card["model_version"]
        assert cfg["derived_from"]["policy_version"] == policy["policy_version"]
        assert cfg["hybrid_version"] == hybrid.hybrid_version_from(cfg, policy["policy_version"])

    def test_cli_does_not_write_into_sealed_version(self):
        """Lệnh chọn cổng từng ghi thẳng hybrid.json vào phiên bản đang chạy; nay phải ghi ra chỗ khác."""
        with pytest.raises(SystemExit, match="niêm phong"):
            hybrid.main([])

    def test_cli_writes_to_out_dir(self, tmp_path, cfg):
        hybrid.main(["--out", str(tmp_path / "hy")])
        written = json.loads((tmp_path / "hy" / hybrid.HYBRID_FILE).read_text(encoding="utf-8"))
        assert written["hybrid_version"] == cfg["hybrid_version"]

    def test_hybrid_json_reproduced_from_validation(self, cfg, splits, val_risk, policy, card):
        fitted = hybrid.fit(splits.val, val_risk, policy, card["model_version"])
        assert fitted["twf_min_risk"] == cfg["twf_min_risk"] and fitted["hybrid_version"] == cfg["hybrid_version"]


class TestReport:
    def test_inspect_never_worse_than_ml(self, evaluation):
        hy = evaluation["hybrid"]
        assert hy["hybrid"]["recall_inspect"] >= hy["ml"]["recall_inspect"]
        assert hy["hybrid"]["precision_inspect"] >= evaluation["targets"]["precision_failure"]
        assert hy["hybrid"]["recall_inspect_or_watch"] >= hy["ml"]["recall_inspect_or_watch"]

    def test_report_reproduced_by_current_artifacts(self, evaluation, splits, risk, policy, cfg):
        fresh = hybrid.report(splits.test, risk(splits.test), policy, cfg)
        assert fresh["ml"] == evaluation["hybrid"]["ml"] and fresh["hybrid"] == evaluation["hybrid"]["hybrid"]

    def test_safety_net_when_model_breaks(self, splits, risk, policy, cfg, binary_model):
        out = hybrid.stress_report(splits.test, risk(splits.test), policy, cfg,
                                   lambda d: binary_model.predict_proba(engineer_features(d))[:, 1])
        broken = out["điểm ML hỏng, ví dụ nạp nhầm file mô hình"]
        assert broken["ml_recall_inspect"] < 0.1 and broken["hybrid_recall_inspect"] >= 0.8
        for s in out.values():
            assert s["hybrid_recall_inspect"] >= s["ml_recall_inspect"]


RECORD = {"Type": "L", "Air temperature [K]": 298.1, "Process temperature [K]": 308.6,
          "Rotational speed [rpm]": 1551, "Torque [Nm]": 42.8, "Tool wear [min]": 0}


@pytest.fixture(scope="module")
def client():
    with TestClient(serve.app) as c:
        yield c


class TestDecideEndpoint:
    def test_contract(self, client, cfg, policy):
        out = client.post("/decide", json={"record": RECORD}).json()
        for key in ("status", "risk_score", "model_version", "alert_level", "alert_source", "rule_hits",
                    "policy_version", "hybrid_version", "explanations"):
            assert key in out, key
        assert out["policy_version"] == policy["policy_version"] and out["hybrid_version"] == cfg["hybrid_version"]

    def test_predict_contract_unchanged(self, client):
        out = client.post("/predict", json={"record": RECORD}).json()
        assert "alert_level" not in out and "risk_score" in out

    def test_bad_record_unreliable(self, client):
        out = client.post("/decide", json={"record": {**RECORD, "Torque [Nm]": None}}).json()
        assert (out["status"], out["alert_level"]) == ("UNRELIABLE", "UNRELIABLE")

    def test_heat_dissipation_record_inspect(self, client):
        hdf = {**RECORD, "Air temperature [K]": 302.0, "Process temperature [K]": 309.0, "Rotational speed [rpm]": 1300}
        out = client.post("/decide", json={"record": hdf}).json()
        assert out["alert_level"] == "INSPECT" and "HDF" in out["rule_hits"]

    def test_tool_wear_window_watch(self, client, splits, risk, policy, cfg):
        """Một bản ghi thật của test: trong cửa sổ mòn dao, điểm giữa cổng TWF và ngưỡng watch."""
        df = splits.test
        r = risk(df)
        rules = rule_alert(df)
        pick = np.where((rules["twf"].values == 1) & (rules["core"].values == 0)
                        & (r >= cfg["twf_min_risk"]) & (r < policy["thresholds"]["watch"]))[0]
        assert len(pick), "không có bản ghi nào để kiểm"
        rec = {k: (v.item() if hasattr(v, "item") else v) for k, v in df.iloc[pick[0]][["Type", *config.VALID_RANGES]].items()}
        out = client.post("/decide", json={"record": rec}).json()
        assert (out["alert_level"], out["alert_source"]) == ("WATCH", "RULE_TWF")

    def test_health_reports_versions(self, client, cfg, policy):
        h = client.get("/health").json()
        assert h["hybrid_version"] == cfg["hybrid_version"] and h["policy_version"] == policy["policy_version"]


def test_evaluation_md_has_hybrid_table():
    from src import config as c
    text = (c.REPORTS_DIR / "evaluation.md").read_text(encoding="utf-8")
    assert "Hybrid luật và ML" in text
    assert json.loads((c.REPORTS_DIR / "evaluation.json").read_text(encoding="utf-8"))["hybrid"]["hybrid_version"] in text
