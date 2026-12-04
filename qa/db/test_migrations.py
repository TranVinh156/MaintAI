"""Migrations, seed và các bất biến cấu trúc của lược đồ."""
from __future__ import annotations

import re
import warnings

import pytest

from dbkit import migration_files, scalar, seed_files

APPEND_ONLY = ["audit_log", "alert_events", "spare_part_movements"]


def test_migration_files_are_versioned_without_gaps():
    versions = [int(re.match(r"V(\d+)__", p.name).group(1)) for p in migration_files()]
    assert versions == list(range(1, len(versions) + 1)), f"phiên bản migration bị trùng/hụt: {versions}"


@pytest.mark.parametrize("path", migration_files(), ids=lambda p: p.name)
def test_migration_is_transactional(path):
    sql = path.read_text(encoding="utf-8")
    body = re.sub(r"--[^\n]*", "", sql).strip().upper()
    assert body.startswith("BEGIN;") and body.rstrip().endswith("COMMIT;"), \
        f"{path.name} phải nằm trọn trong BEGIN/COMMIT để lỗi giữa chừng không để lại lược đồ dở dang"


@pytest.mark.bug("QA-DB-03")
def test_sql_constraint_suite_passes(pg):
    """Chạy bộ test SQL gốc db/tests/test_schema.sql trên DB đã migrate + MỌI seed (gồm mock_data)."""
    from dbkit import DB_DIR
    res = pg.psql_file(DB_DIR / "tests" / "test_schema.sql")
    out = res.stdout.decode("utf-8", "replace") + res.stderr.decode("utf-8", "replace")
    assert res.returncode == 0, out[-3000:]
    m = re.search(r"tests_passed\s*-+\s*(\d+)", out)
    assert m and int(m.group(1)) >= 61, out[-1500:]


def test_seed_is_idempotent(pg):
    tables = ["roles", "areas", "machines", "users", "failure_types", "alert_status_transitions",
              "alert_transition_roles", "kb_documents", "kb_chunks", "checklist_template_items",
              "model_versions", "policy_versions", "decision_versions", "model_stage_events",
              "kb_versions", "kb_version_documents", "kb_chunk_key_points"]
    count_sql = " UNION ALL ".join(f"SELECT '{t}', count(*) FROM {t}" for t in tables)
    with pg.connect() as c:
        before = dict(c.execute(count_sql).fetchall())
    for f in seed_files():
        res = pg.psql_file(f)
        assert res.returncode == 0, f"chạy lại {f.name} lỗi: {res.stderr.decode('utf-8', 'replace')}"
    with pg.connect() as c:
        after = dict(c.execute(count_sql).fetchall())
    assert before == after


def test_every_table_has_primary_key(conn):
    rows = conn.execute("""
        SELECT c.relnamespace::regnamespace || '.' || c.relname
        FROM pg_class c
        WHERE c.relkind = 'r' AND c.relnamespace::regnamespace::text IN ('public', 'telemetry')
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')
    """).fetchall()
    assert rows == []


def test_core_objects_exist(conn):
    names = {r[0] for r in conn.execute(
        "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','v')")}
    required = {"machines", "sensor_readings", "predictions", "alerts", "alert_events", "work_orders",
                "work_order_items", "briefs", "brief_feedback", "users", "otp_challenges", "audit_log",
                "v_alert_queue", "v_machine_overview", "v_brief_display_items", "v_kb_chunk_refs",
                "v_feedback_labels", "v_user_directory"}
    assert required <= names, f"thiếu: {sorted(required - names)}"


def test_security_definer_functions_are_hardened(conn):
    """Mọi hàm SECURITY DEFINER phải cố định search_path và KHÔNG cho PUBLIC thực thi.

    Bảo vệ hồi quy cho migration mới (vd. V003): hàm tạo sau REVOKE ... ON ALL FUNCTIONS
    sẽ lại được PUBLIC EXECUTE theo mặc định của PostgreSQL.
    """
    rows = conn.execute("""
        SELECT p.oid::regprocedure::text,
               coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=%' AS pinned,
               has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec
        FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
          AND p.prorettype <> 'trigger'::regtype   -- hàm trigger không gọi trực tiếp được
    """).fetchall()
    assert rows, "không tìm thấy hàm SECURITY DEFINER nào"
    bad = [(f, pinned, pub) for f, pinned, pub in rows if not pinned or pub]
    assert bad == [], f"(hàm, có search_path, PUBLIC thực thi được): {bad}"


@pytest.mark.bug("QA-DB-02")
@pytest.mark.parametrize("table", APPEND_ONLY)
def test_append_only_tables_reject_truncate(connect, table):
    """README: 'Nhật ký không sửa được ... kể cả với chủ sở hữu'. Trigger hàng không chặn TRUNCATE."""
    import psycopg
    c = connect(autocommit=False)
    try:
        with pytest.raises(psycopg.Error):
            c.execute(f"TRUNCATE {table} CASCADE")
    finally:
        c.rollback()


def test_foreign_keys_have_supporting_index(conn):
    """Thông tin: FK không có index phía con làm DELETE/UPDATE bảng cha quét toàn bảng."""
    rows = conn.execute("""
        SELECT c.conrelid::regclass::text, a.attname
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
          AND NOT EXISTS (
            SELECT 1 FROM pg_index i
            WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
        ORDER BY 1, 2
    """).fetchall()
    hot = {"sensor_readings", "predictions", "alerts", "alert_events", "work_orders", "briefs"}
    hot_missing = [r for r in rows if r[0] in hot]
    if rows:
        warnings.warn(f"{len(rows)} FK chưa có index; trên bảng hot path: {hot_missing}")
