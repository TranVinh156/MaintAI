"""Xuất dữ liệu vận hành thành dataset (G36): chỉ đọc, tất định, đăng ký kèm khoảng thời gian và truy vấn.

DB thật được thay bằng một "psql" giả: script Python đọc SQL từ stdin, kiểm truy vấn chạy dưới vai trò chỉ đọc rồi
in CSV. Truy vấn trên schema thật được kiểm ở qa/db (test_extract_query_runs_as_analyst).
"""
import json
import sys
from datetime import date

import pytest

from src import datasets, extract

CSV = (
    "reading_id,received_at_utc,machine_code,Type,Air temperature [K],Process temperature [K],Rotational speed [rpm],"
    "Torque [Nm],Tool wear [min],quality_status,source_row_id,prediction_mode,risk_score,alert_level,model_version,"
    "policy_version,decision_version,alert_source,label,outcome\r\n"
    "1,2026-11-01T01:00:00.000000Z,CNC-01,L,300.1,310.2,1500,40.1,100,VALID,7,ML,0.12,NORMAL,m,p,d,ML,,\r\n"
    "2,2026-11-01T01:10:00.000000Z,CNC-01,L,300.2,310.1,1300,60.0,220,VALID,8,ML,0.81,INSPECT,m,p,d,ML,1,DETECTED_AND_FIXED\r\n"
    "3,2026-11-01T01:20:00.000000Z,CNC-02,M,,,,,,INVALID,,ERROR,,UNRELIABLE,,,,,,\r\n"
)

FAKE_PSQL = """
import sys
sql = sys.stdin.read()
assert sql.startswith("SET ROLE maintai_analyst;"), sql
assert "COPY (" in sql and "TO STDOUT" in sql
assert "Asia/Ho_Chi_Minh" in sql
sys.stdout.buffer.write({csv!r}.encode())
"""


@pytest.fixture
def env(tmp_path):
    script = tmp_path / "fake_psql.py"
    script.write_text(FAKE_PSQL.format(csv=CSV), encoding="utf-8")
    return {"psql": f'"{sys.executable}" "{script}"', "out_dir": tmp_path / "data" / "operational",
            "registry": tmp_path / "data" / "datasets.json", "root": tmp_path}


def _run(env, **kw):
    return extract.extract(date(2026, 11, 1), date(2026, 12, 1), env["psql"], out_dir=env["out_dir"],
                           registry=env["registry"], root=env["root"], **kw)


def test_extract_writes_and_registers_operational_dataset(env):
    e = _run(env)
    assert e["created"] and e["kind"] == "operational"
    assert e["dataset_id"].startswith("ops-20261101-20261201-")
    assert e["path"] == f"data/operational/{e['dataset_id']}.csv"
    assert e["window"] == {"from": "2026-11-01", "to": "2026-12-01", "timezone": "Asia/Ho_Chi_Minh"}
    assert e["query_sha256"] == extract.query_sha256()
    assert e["labels"] == {"failure": 1, "no_failure": 0, "unlabeled": 2}
    assert e["quality"] == {"VALID": 2, "SUSPECT": 0, "INVALID": 1} and e["n_machines"] == 2
    written = (env["root"] / e["path"]).read_bytes()
    assert b"\r" not in written, "CR của docker exec bị bỏ để cùng dữ liệu ra cùng mã băm"
    assert datasets.problems(env["registry"], env["root"]) == []


def test_same_content_is_not_registered_twice(env):
    first, again = _run(env), _run(env)
    assert again["dataset_id"] == first["dataset_id"] and not again["created"]
    assert len(json.loads(env["registry"].read_text(encoding="utf-8"))["datasets"]) == 1


def test_query_never_writes_and_uses_half_open_window():
    sql = extract.build_sql(date(2026, 11, 1), date(2026, 12, 1))
    assert sql.startswith("SET ROLE maintai_analyst;")
    upper = sql.upper()
    assert not any(w in upper for w in ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE ", "DROP "))
    assert "received_at >= (timestamp '2026-11-01'" in sql and "received_at < (timestamp '2026-12-01'" in sql
    with pytest.raises(ValueError):
        extract.build_sql(date(2026, 12, 1), date(2026, 11, 1))


def test_psql_failure_is_reported(env, tmp_path):
    bad = tmp_path / "bad_psql.py"
    bad.write_text("import sys; sys.stderr.write('permission denied'); sys.exit(3)", encoding="utf-8")
    with pytest.raises(RuntimeError, match="permission denied"):
        extract.extract(date(2026, 11, 1), date(2026, 12, 1), f'"{sys.executable}" "{bad}"', out_dir=env["out_dir"],
                        registry=env["registry"], root=env["root"])
