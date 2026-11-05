"""Ma trận phân quyền DB (vùng tin cậy, db/README.md mục 5)."""
from __future__ import annotations

import psycopg
import pytest

from dbkit import as_role, open_alert, user_id

ROLES = ["maintai_api", "maintai_worker", "maintai_analyst"]


def priv(conn, role, table, p):
    return conn.execute("SELECT has_table_privilege(%s, %s, %s)", (role, table, p)).fetchone()[0]


def all_tables(conn):
    return [r[0] for r in conn.execute("""
        SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname IN ('public', 'telemetry') ORDER BY 1""")]


# (vai trò, bảng, quyền) KHÔNG được có
FORBIDDEN = [
    ("maintai_api", "alerts", "INSERT"), ("maintai_api", "alerts", "UPDATE"),
    ("maintai_api", "alert_events", "INSERT"), ("maintai_api", "machines", "UPDATE"),
    ("maintai_api", "users", "INSERT"), ("maintai_api", "users", "UPDATE"),
    ("maintai_api", "api_keys", "INSERT"), ("maintai_api", "audit_log", "UPDATE"),
    ("maintai_api", "sensor_readings", "UPDATE"), ("maintai_api", "predictions", "UPDATE"),
    ("maintai_worker", "alerts", "UPDATE"), ("maintai_worker", "alerts", "INSERT"),
    ("maintai_worker", "alert_events", "INSERT"), ("maintai_worker", "work_orders", "INSERT"),
    ("maintai_worker", "work_orders", "UPDATE"), ("maintai_worker", "predictions", "INSERT"),
    ("maintai_worker", "users", "SELECT"), ("maintai_worker", "otp_challenges", "SELECT"),
    ("maintai_worker", "api_keys", "SELECT"), ("maintai_worker", "audit_log", "SELECT"),
    ("maintai_analyst", "users", "SELECT"), ("maintai_analyst", "otp_challenges", "SELECT"),
    ("maintai_analyst", "api_keys", "SELECT"),
]


@pytest.mark.parametrize("role,table,p", FORBIDDEN, ids=lambda x: str(x))
def test_forbidden_privilege(conn, role, table, p):
    assert not priv(conn, role, table, p), f"{role} không được có {p} trên {table}"


# DELETE có chủ đích: chỉ bảng cấu hình/lịch, xoá không làm mất lịch sử nghiệp vụ (mọi thay đổi vẫn ghi audit_log).
# Mỗi mục phải ứng với một API trong docs/thiet-ke-phan-he-quan-ly.md §5. Bảng lịch sử (alert_events,
# work_order_events, shift_handovers, ...) không bao giờ được vào danh sách này.
DELETE_ALLOWED = {
    ("maintai_api", "public.shift_schedules"),            # V003: giờ máy vận hành
    ("maintai_api", "public.user_skills"),                # V006: PUT /api/admin/users/{id}/skills thay cả tập
    ("maintai_api", "public.checklist_template_skills"),  # V006: PUT /api/checklist-templates/{id}/skills
    ("maintai_api", "public.shifts"),                     # V006: DELETE /api/shifts/{id}, chỉ ca chưa bắt đầu, chưa bàn giao
    ("maintai_api", "public.shift_members"),              # V006: PUT /api/shifts/{id}/members thay cả tập
    ("maintai_api", "public.user_absences"),              # V007: DELETE /api/absences/{id}
}


@pytest.mark.parametrize("role", ROLES)
def test_no_app_role_can_delete_or_truncate(conn, role):
    bad = [(t, p) for t in all_tables(conn) for p in ("DELETE", "TRUNCATE")
           if priv(conn, role, t, p) and not (p == "DELETE" and (role, t) in DELETE_ALLOWED)]
    assert bad == []


def test_api_cannot_write_machine_status_directly(conn):
    """V003 cấp INSERT/UPDATE theo cột cho machines: cột status vẫn phải đi qua fn_machine_set_status."""
    for col in ("status", "status_changed_at"):
        assert not conn.execute("SELECT has_column_privilege('maintai_api', 'machines', %s, 'UPDATE')",
                                (col,)).fetchone()[0], col


def test_analyst_is_read_only(conn):
    bad = [(t, p) for t in all_tables(conn) for p in ("INSERT", "UPDATE") if priv(conn, "maintai_analyst", t, p)]
    assert bad == []


def test_new_tables_are_not_left_without_grants(conn):
    """Bảng mới (vd. outbox_events ở V003) phải được cấp quyền cho ít nhất một vai trò ứng dụng."""
    orphan = [t for t in all_tables(conn)
              if not any(priv(conn, r, t, "SELECT") or priv(conn, r, t, "INSERT") for r in ROLES)]
    assert orphan == []


@pytest.mark.parametrize("fn", [
    "fn_alert_transition(bigint,integer,text,bigint,uuid,text,text)",
    "fn_alert_open(bigint,text,text,text,bigint,uuid)",
    "fn_machine_set_status(bigint,text,text,uuid)",
])
@pytest.mark.parametrize("role", ["maintai_worker", "maintai_analyst"])
def test_containment_roles_cannot_call_state_functions(conn, role, fn):
    assert not conn.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')", (role, fn)).fetchone()[0]


def test_worker_cannot_transition_alert_even_by_direct_call(conn):
    aid, _ = open_alert(conn, "CNCA0011")
    lead = user_id(conn, "truongca.a")
    with as_role(conn, "maintai_worker"):
        conn.execute("SAVEPOINT s")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("SELECT fn_alert_transition(%s, 1, 'ACKNOWLEDGED', %s, gen_random_uuid())", (aid, lead))
        conn.execute("ROLLBACK TO SAVEPOINT s")


def test_api_cannot_read_back_telemetry_events(conn):
    with as_role(conn, "maintai_api"):
        conn.execute("SAVEPOINT s")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("SELECT * FROM telemetry.ui_events LIMIT 1")
        conn.execute("ROLLBACK TO SAVEPOINT s")
