"""Vòng đời cảnh báo qua fn_alert_open / fn_alert_transition (vai trò maintai_api)."""
from __future__ import annotations

import psycopg
import pytest

from dbkit import as_role, close_all_open_alerts, machine_id, open_alert, scalar, user_id

TRANSITION = "SELECT status, version, outcome FROM fn_alert_transition(%s, %s, %s, %s, gen_random_uuid(), %s, %s)"


def transition(c, aid, ver, to, actor, note=None, outcome=None):
    return c.execute(TRANSITION, (aid, ver, to, actor, note, outcome)).fetchone()


def expect_state(c, sql, params, state):
    c.execute("SAVEPOINT s")
    with pytest.raises(psycopg.Error) as ei:
        c.execute(sql, params)
    c.execute("ROLLBACK TO SAVEPOINT s")
    assert ei.value.sqlstate == state, f"chờ {state}, nhận {ei.value.sqlstate}: {ei.value}"


@pytest.fixture
def fresh_alert(conn):
    close_all_open_alerts(conn, "CNCA0012")
    with as_role(conn, "maintai_api"):
        aid, is_new = open_alert(conn, "CNCA0012")
    assert is_new
    return aid


def test_happy_path_open_ack_progress_resolve(conn, fresh_alert):
    aid, lead, ktv = fresh_alert, user_id(conn, "truongca.a"), user_id(conn, "ktv.an")
    with as_role(conn, "maintai_api"):
        assert transition(conn, aid, 1, "ACKNOWLEDGED", lead)[:2] == ("ACKNOWLEDGED", 2)
        assert transition(conn, aid, 2, "IN_PROGRESS", ktv)[:2] == ("IN_PROGRESS", 3)
        assert transition(conn, aid, 3, "RESOLVED", ktv, "đã thay dao", "DETECTED_AND_FIXED") == \
            ("RESOLVED", 4, "DETECTED_AND_FIXED")
    assert scalar(conn, "SELECT count(*) FROM alert_events WHERE alert_id = %s", (aid,)) == 4
    assert scalar(conn, "SELECT count(*) FROM audit_log WHERE object_type='alert' AND object_id=%s", (str(aid),)) == 4
    assert scalar(conn, "SELECT label FROM v_feedback_labels WHERE alert_id = %s", (aid,)) == 1


def test_dedupe_merges_repeat_hit(conn, fresh_alert):
    with as_role(conn, "maintai_api"):
        aid2, is_new = open_alert(conn, "CNCA0012")
    assert (aid2, is_new) == (fresh_alert, False)
    assert scalar(conn, "SELECT hit_count FROM v_alert_queue WHERE id = %s", (fresh_alert,)) == 2


def test_stale_version_is_ma409(conn, fresh_alert):
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_api"):
        transition(conn, fresh_alert, 1, "ACKNOWLEDGED", lead)
        expect_state(conn, TRANSITION, (fresh_alert, 1, "IN_PROGRESS", lead, None, None), "MA409")


@pytest.mark.bug("QA-DB-01")
def test_null_expected_version_does_not_bypass_optimistic_lock(conn, fresh_alert):
    """`a.version <> NULL` là NULL nên IF bỏ qua: gọi với p_expected_version = NULL vượt khoá lạc quan."""
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_api"):
        transition(conn, fresh_alert, 1, "ACKNOWLEDGED", lead)          # version -> 2
        conn.execute("SAVEPOINT s")
        try:
            conn.execute(TRANSITION, (fresh_alert, None, "IN_PROGRESS", lead, None, None))
        except psycopg.Error:
            conn.execute("ROLLBACK TO SAVEPOINT s")
            return
        pytest.fail("fn_alert_transition chấp nhận p_expected_version = NULL và ghi đè trạng thái")


@pytest.mark.parametrize("to,actor,outcome,state", [
    ("RESOLVED", "truongca.a", "DETECTED_AND_FIXED", "MA422"),   # OPEN -> RESOLVED không có trong máy trạng thái
    ("IN_PROGRESS", "truongca.a", None, "MA422"),
    ("ESCALATED", "ktv.an", None, "MA403"),                      # KTV không được chuyển cấp
    ("ACKNOWLEDGED", "quanly.sx", None, "MA403"),                # quản lý SX không có trong ma trận
    ("NOT_A_STATUS", "truongca.a", None, "MA422"),
])
def test_rejected_transitions(conn, fresh_alert, to, actor, outcome, state):
    with as_role(conn, "maintai_api"):
        expect_state(conn, TRANSITION, (fresh_alert, 1, to, user_id(conn, actor), None, outcome), state)


def test_disabled_user_is_ma401(conn, fresh_alert):
    conn.execute("UPDATE users SET disabled_at = now() WHERE username = 'ktv.giang'")
    with as_role(conn, "maintai_api"):
        expect_state(conn, TRANSITION, (fresh_alert, 1, "ACKNOWLEDGED", user_id(conn, "ktv.giang"), None, None),
                     "MA401")


def test_unknown_alert_is_no_data_found(conn):
    with as_role(conn, "maintai_api"):
        expect_state(conn, TRANSITION, (987654321, 1, "ACKNOWLEDGED", user_id(conn, "truongca.a"), None, None),
                     "P0002")


def test_close_requires_matching_outcome(conn, fresh_alert):
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_api"):
        transition(conn, fresh_alert, 1, "ACKNOWLEDGED", lead)
        expect_state(conn, TRANSITION, (fresh_alert, 2, "FALSE_ALARM", lead, None, None), "23514")
        expect_state(conn, TRANSITION, (fresh_alert, 2, "FALSE_ALARM", lead, None, "DETECTED_AND_FIXED"), "23514")
        expect_state(conn, TRANSITION, (fresh_alert, 2, "IN_PROGRESS", lead, None, "NO_ABNORMALITY"), "23514")
        assert transition(conn, fresh_alert, 2, "FALSE_ALARM", lead, "ok", "NO_ABNORMALITY")[0] == "FALSE_ALARM"
    assert scalar(conn, "SELECT label FROM v_feedback_labels WHERE alert_id = %s", (fresh_alert,)) == 0


def test_system_escalation_only_from_open(conn, fresh_alert):
    with as_role(conn, "maintai_api"):
        assert transition(conn, fresh_alert, 1, "ESCALATED", None)[0] == "ESCALATED"
        expect_state(conn, TRANSITION, (fresh_alert, 2, "RESOLVED", None, None, "NOT_CHECKED"), "MA422")


def test_reopen_after_close_creates_new_alert(conn, fresh_alert):
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_api"):
        transition(conn, fresh_alert, 1, "ACKNOWLEDGED", lead)
        transition(conn, fresh_alert, 2, "RESOLVED", lead, None, "NOT_CHECKED")
        aid2, is_new = open_alert(conn, "CNCA0012")
    assert is_new and aid2 != fresh_alert


# ---------------------------------------------------------------------------
# Khớp hợp đồng FE (domain.ts) ở tầng view
# ---------------------------------------------------------------------------
def view_columns(conn, view):
    return {r[0] for r in conn.execute(
        "SELECT attname FROM pg_attribute WHERE attrelid = %s::regclass AND attnum > 0", (view,))}


def test_alert_queue_covers_fe_alert(conn):
    need = {"code", "machine_code", "area_name", "opened_at", "status", "peak_risk", "failure_type_code",
            "failure_type_name", "cause_factors", "assigned_area_name", "version"}
    assert need <= view_columns(conn, "v_alert_queue")


def test_machine_overview_covers_fe_machine(conn):
    need = {"code", "area_name", "status", "in_shift", "risk_score", "alert_level", "top_failure_type",
            "air_temp_k", "process_temp_k", "rotational_speed_rpm", "torque_nm", "tool_wear_min",
            "model_version", "last_seen_at"}
    assert need <= view_columns(conn, "v_machine_overview")


def test_machine_without_data_is_not_shown_as_normal(conn):
    """FR-08: máy chưa có dữ liệu phải là UNKNOWN, không bao giờ NORMAL."""
    mid = machine_id(conn, "CNCD0011")
    if scalar(conn, "SELECT count(*) FROM sensor_readings WHERE machine_id = %s", (mid,)):
        pytest.skip("CNCD0011 đã có dữ liệu trong seed")
    assert scalar(conn, "SELECT status FROM v_machine_overview WHERE id = %s", (mid,)) == "UNKNOWN"
