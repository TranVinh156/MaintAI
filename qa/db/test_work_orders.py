"""Lệnh công việc (CMMS-lite) và brief: ràng buộc DB mà API dựa vào."""
from __future__ import annotations

import psycopg
import pytest

from dbkit import as_role, close_all_open_alerts, machine_id, open_alert, scalar, user_id

INSERT_WO = """INSERT INTO work_orders (origin, alert_id, machine_id, assigned_area_id, title, created_by)
               VALUES ('ALERT', %s, %s, (SELECT id FROM areas WHERE code = %s), %s, %s) RETURNING id"""


@pytest.fixture
def alert_cnc31(conn):
    close_all_open_alerts(conn, "CNCC0001")
    with as_role(conn, "maintai_api"):
        aid, _ = open_alert(conn, "CNCC0001")
    return aid


def fails(conn, sql, params, exc=psycopg.Error):
    conn.execute("SAVEPOINT s")
    with pytest.raises(exc) as ei:
        conn.execute(sql, params)
    conn.execute("ROLLBACK TO SAVEPOINT s")
    return ei.value


def test_work_order_must_match_alert_machine(conn, alert_cnc31):
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_api"):
        e = fails(conn, INSERT_WO, (alert_cnc31, machine_id(conn, "CNCA0001"), "C", "x", lead))
    assert e.sqlstate == "23503"


def test_one_active_work_order_per_alert(conn, alert_cnc31):
    lead, mid = user_id(conn, "truongca.a"), machine_id(conn, "CNCC0001")
    with as_role(conn, "maintai_api"):
        conn.execute(INSERT_WO, (alert_cnc31, mid, "C", "Kiểm tra dao", lead))
        e = fails(conn, INSERT_WO, (alert_cnc31, mid, "C", "Lần 2", lead))
    assert e.sqlstate == "23505"


def test_done_requires_result_and_assignee(conn, alert_cnc31):
    lead, ktv, mid = user_id(conn, "truongca.a"), user_id(conn, "ktv.hoa"), machine_id(conn, "CNCC0001")
    with as_role(conn, "maintai_api"):
        wo = conn.execute(INSERT_WO, (alert_cnc31, mid, "C", "Kiểm tra dao", lead)).fetchone()[0]
        e = fails(conn, "UPDATE work_orders SET status='DONE', completed_at=now() WHERE id=%s", (wo,))
        assert e.sqlstate == "23514"   # chưa có người tiếp nhận / kết quả
        conn.execute("UPDATE work_orders SET status='IN_PROGRESS', assignee_user_id=%s, accepted_at=now() "
                     "WHERE id=%s", (ktv, wo))
        e = fails(conn, "UPDATE work_orders SET status='DONE', completed_at=now(), result_note='  ' WHERE id=%s",
                  (wo,))
        assert e.sqlstate == "23514"
        conn.execute("UPDATE work_orders SET status='DONE', completed_at=now(), result_note='Đã thay dao' "
                     "WHERE id=%s", (wo,))
    assert scalar(conn, "SELECT code FROM work_orders WHERE id=%s", (wo,)).startswith("CV-")


def test_blank_title_rejected(conn, alert_cnc31):
    with as_role(conn, "maintai_api"):
        e = fails(conn, INSERT_WO, (alert_cnc31, machine_id(conn, "CNCC0001"), "C", "   ", user_id(conn, "truongca.a")))
    assert e.sqlstate == "23514"


def test_one_inflight_brief_per_alert(conn, alert_cnc31):
    """V003 tự tạo job brief khi mở cảnh báo; tạo thêm một job khi job cũ còn PENDING phải bị chặn."""
    assert scalar(conn, "SELECT count(*) FROM briefs WHERE alert_id=%s AND status='PENDING'", (alert_cnc31,)) == 1
    with as_role(conn, "maintai_api"):
        e = fails(conn, "INSERT INTO briefs (alert_id) VALUES (%s)", (alert_cnc31,))
    assert e.sqlstate == "23505"


def test_label_leak_blocked_on_ingest(conn):
    with as_role(conn, "maintai_api"):
        e = fails(conn, """INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k,
                      rotational_speed_rpm, torque_nm, tool_wear_min, raw, quality_status)
                    VALUES (%s, 777777, gen_random_uuid(), 300, 310, 1500, 40, 10,
                            '{"Machine failure": 1}', 'VALID')""", (machine_id(conn, "CNCC0001"),))
    assert e.sqlstate == "23514"
