"""C2 data contract (backend/app/contract.py): mọi nhánh của check() và chặn rò nhãn."""
from datetime import datetime, timedelta, timezone

import pytest

contract = pytest.importorskip("backend.app.contract")

NOW = datetime(2026, 11, 4, 7, 0, tzinfo=timezone.utc)
GOOD = {"airTemperatureK": 298.8, "processTemperatureK": 308.9, "rotationalSpeedRpm": 1455,
        "torqueNm": 41.3, "toolWearMin": 108}


def run(values=None, measured_at=None, previous=(), severity=None, **override):
    v = dict(GOOD if values is None else values)
    v.update(override)
    return contract.check(v, measured_at, NOW, list(previous), severity)


def test_valid_record():
    r = run()
    assert r.quality_status == "VALID" and r.issues == {}
    assert r.values == {"air_temp_k": 298.8, "process_temp_k": 308.9, "rotational_speed_rpm": 1455,
                        "torque_nm": 41.3, "tool_wear_min": 108}


@pytest.mark.parametrize("field", list(contract.FIELDS))
def test_missing_field_is_invalid(field):
    v = dict(GOOD)
    v.pop(field)
    r = run(v)
    assert r.quality_status == "INVALID" and "MISSING_FIELD" in r.issues
    assert r.values[contract.FIELDS[field][0]] is None


@pytest.mark.parametrize("bad", [True, "300", float("nan"), float("inf"), [1], {"v": 1}])
def test_wrong_type_is_invalid(bad):
    r = run(airTemperatureK=bad)
    assert r.quality_status == "INVALID" and "WRONG_TYPE" in r.issues
    assert r.values["air_temp_k"] is None


def test_int_field_rejects_fraction_but_accepts_integral_float():
    assert "WRONG_TYPE" in run(rotationalSpeedRpm=1455.5).issues
    r = run(rotationalSpeedRpm=1455.0)
    assert r.quality_status == "VALID" and isinstance(r.values["rotational_speed_rpm"], int)


@pytest.mark.parametrize("field,value", [("airTemperatureK", 249.9), ("processTemperatureK", 451),
                                         ("rotationalSpeedRpm", -1), ("torqueNm", 200.1),
                                         ("toolWearMin", 1001)])
def test_physical_limit_is_invalid(field, value):
    r = run(**{field: value})
    assert r.quality_status == "INVALID" and "PHYSICAL_LIMIT" in r.issues


def test_boundaries_of_physical_limit_are_inclusive():
    assert "PHYSICAL_LIMIT" not in run(torqueNm=0.0).issues
    assert "PHYSICAL_LIMIT" not in run(rotationalSpeedRpm=6000).issues


def test_out_of_training_domain_is_suspect():
    r = run(toolWearMin=300)
    assert r.quality_status == "SUSPECT" and "OUT_OF_TRAINING_DOMAIN" in r.issues
    assert r.values["tool_wear_min"] == 300   # vẫn giữ giá trị, chỉ gắn cờ


def test_process_colder_than_air_is_invalid():
    r = run(airTemperatureK=305.0, processTemperatureK=304.0)
    assert "TEMP_RELATION" in r.issues and r.quality_status == "INVALID"


def test_stuck_value_needs_full_window():
    same = {c: GOOD_COL for c, GOOD_COL in run().values.items()}
    assert "STUCK_VALUE" not in run(previous=[same]).issues
    r = run(previous=[same, same])
    assert "STUCK_VALUE" in r.issues and r.quality_status == "SUSPECT"


@pytest.mark.parametrize("skew_min,flag", [(14, False), (16, True), (-16, True)])
def test_clock_skew(skew_min, flag):
    r = run(measured_at=NOW - timedelta(minutes=skew_min))
    assert ("CLOCK_SKEW" in r.issues) is flag


def test_naive_measured_at_is_treated_as_utc():
    r = run(measured_at=(NOW - timedelta(minutes=1)).replace(tzinfo=None))
    assert "CLOCK_SKEW" not in r.issues


def test_severity_override_downgrades_rule():
    r = run(airTemperatureK=305.0, processTemperatureK=304.0, severity={"TEMP_RELATION": "SUSPECT"})
    assert r.quality_status == "SUSPECT"


def test_missing_value_stays_invalid_even_if_rule_downgraded():
    """CHECK của sensor_readings: thiếu giá trị => INVALID bất kể cấu hình mức độ."""
    v = dict(GOOD)
    v.pop("torqueNm")
    assert run(v, severity={"MISSING_FIELD": "SUSPECT"}).quality_status == "INVALID"


@pytest.mark.parametrize("payload", [None, [], "x", 42])
def test_non_dict_values_do_not_crash(payload):
    r = contract.check(payload, None, NOW, [], None)
    assert r.quality_status == "INVALID"


def test_model_record_matches_ml_columns():
    rec = run().model_record("M")
    assert list(rec) == ["Type", "Air temperature [K]", "Process temperature [K]", "Rotational speed [rpm]",
                         "Torque [Nm]", "Tool wear [min]"]


def test_training_domain_matches_ml_config(repo_root):
    import importlib.util
    spec = importlib.util.spec_from_file_location("ml_config", repo_root / "ml" / "src" / "config.py")
    cfg = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cfg)
    for _api, (_col, _k, _phys, domain, ml_name) in contract.FIELDS.items():
        assert tuple(map(float, domain)) == tuple(map(float, cfg.VALID_RANGES[ml_name])), ml_name


@pytest.mark.parametrize("raw", [
    {"Machine failure": 1}, {"values": {"TWF": 0}}, {"meta": {"x": {" hdf ": 1}}},
])
def test_label_keys_found_in_nested_dicts(raw):
    assert contract.find_label_keys(raw)


@pytest.mark.bug("QA-BE-01")
@pytest.mark.parametrize("raw", [
    {"batch": [{"Machine failure": 1}]},
    {"values": {"extra": [{"TWF": 1}]}},
])
def test_label_keys_found_inside_lists(raw):
    """find_label_keys không duyệt list: nhãn nằm trong mảng lọt vào sensor_readings.raw
    (CHECK của DB cũng chỉ xét khoá cấp 1)."""
    assert contract.find_label_keys(raw)
