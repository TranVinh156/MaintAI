"""Đồng thời thật: nhiều kết nối, có COMMIT (chạy trên DB tạm)."""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest

from dbkit import close_all_open_alerts, machine_id, new_reading, scalar, user_id

pytestmark = [pytest.mark.concurrency, pytest.mark.destructive]


def test_two_users_ack_same_version_exactly_one_wins(connect):
    """Hai trưởng ca bấm ACK cùng lúc với cùng version: đúng một thành công, người kia nhận MA409."""
    setup = connect()
    close_all_open_alerts(setup, "CNCB0006")
    rid = new_reading(setup, "CNCB0006")
    aid = scalar(setup, "SELECT alert_id FROM fn_alert_open(%s,'FAILURE_RISK','ML','TWF',%s,gen_random_uuid())",
                 (machine_id(setup, "CNCB0006"), rid))
    lead = user_id(setup, "truongca.a")

    a, b = connect(autocommit=False), connect(autocommit=False)
    sql = "SELECT version FROM fn_alert_transition(%s, 1, 'ACKNOWLEDGED', %s, gen_random_uuid())"
    a.execute(sql, (aid, lead))                 # A giữ khoá dòng, chưa commit

    result = {}

    def run_b():
        try:
            b.execute(sql, (aid, lead))
            b.commit()
            result["b"] = "ok"
        except psycopg.Error as e:
            b.rollback()
            result["b"] = e.sqlstate

    t = threading.Thread(target=run_b)
    t.start()
    t.join(timeout=1.0)
    assert t.is_alive(), "B phải bị chặn bởi khoá dòng của A (SELECT ... FOR UPDATE)"
    a.commit()
    t.join(timeout=10)
    assert result.get("b") == "MA409"
    assert scalar(setup, "SELECT count(*) FROM alert_events WHERE alert_id=%s AND to_status='ACKNOWLEDGED'",
                  (aid,)) == 1


def test_concurrent_open_creates_single_alert(connect):
    setup = connect()
    close_all_open_alerts(setup, "CNCB0007")
    mid = machine_id(setup, "CNCB0007")
    readings = [new_reading(setup, "CNCB0007") for _ in range(8)]
    barrier = threading.Barrier(len(readings))

    def worker(rid):
        c = connect()
        barrier.wait()
        return c.execute("SELECT alert_id, is_new FROM fn_alert_open(%s,'FAILURE_RISK','ML','TWF',%s,"
                         "gen_random_uuid())", (mid, rid)).fetchone()

    with ThreadPoolExecutor(len(readings)) as ex:
        results = list(ex.map(worker, readings))
    assert len({r[0] for r in results}) == 1, results
    assert sum(r[1] for r in results) == 1, results
    assert scalar(setup, "SELECT hit_count FROM v_alert_queue WHERE id = %s", (results[0][0],)) == len(readings)


def test_duplicate_ingest_same_seq_is_rejected(connect):
    """At-least-once: simulator gửi lại cùng (machine, seq) đồng thời: chỉ một bản ghi."""
    setup = connect()
    mid = machine_id(setup, "CNCB0008")
    seq = 10**12 + mid
    barrier = threading.Barrier(4)
    sql = """INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k,
               rotational_speed_rpm, torque_nm, tool_wear_min, raw, quality_status)
             VALUES (%s, %s, gen_random_uuid(), 300, 310, 1500, 40, 10, '{}', 'VALID')"""

    def worker(_):
        c = connect()
        barrier.wait()
        try:
            c.execute(sql, (mid, seq))
            return "ok"
        except psycopg.errors.UniqueViolation:
            return "dup"

    with ThreadPoolExecutor(4) as ex:
        out = list(ex.map(worker, range(4)))
    assert sorted(out) == ["dup", "dup", "dup", "ok"]
