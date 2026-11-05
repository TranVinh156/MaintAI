"""V003: outbox cho Worker/RAG (bước 10-11 của hình 1) và thông báo đẩy."""
from __future__ import annotations

import psycopg
import pytest

from dbkit import as_role, close_all_open_alerts, machine_id, new_reading, open_alert, scalar, user_id



@pytest.fixture(autouse=True)
def _need_outbox(conn):
    if not scalar(conn, "SELECT to_regclass('public.outbox_events') IS NOT NULL"):
        pytest.skip("chưa có outbox_events (V003)")


def test_failure_alert_enqueues_brief_and_outbox_atomically(conn):
    close_all_open_alerts(conn, "CNCC0003")
    with as_role(conn, "maintai_api"):
        aid, is_new = open_alert(conn, "CNCC0003")
    assert is_new
    brief = conn.execute("SELECT id, status FROM briefs WHERE alert_id=%s", (aid,)).fetchall()
    assert len(brief) == 1 and brief[0][1] == "PENDING"
    ev = conn.execute("SELECT event_type, status, payload->>'alert_id' FROM outbox_events "
                      "WHERE aggregate_type='brief' AND aggregate_id=%s", (brief[0][0],)).fetchall()
    assert ev == [("brief.requested", "PENDING", str(aid))]


def test_repeat_hit_does_not_enqueue_again(conn):
    close_all_open_alerts(conn, "CNCC0004")
    with as_role(conn, "maintai_api"):
        aid, _ = open_alert(conn, "CNCC0004")
        open_alert(conn, "CNCC0004")
    assert scalar(conn, "SELECT count(*) FROM briefs WHERE alert_id=%s", (aid,)) == 1


def test_non_failure_alert_has_no_brief(conn):
    close_all_open_alerts(conn, "CNCC0005")
    rid = new_reading(conn, "CNCC0005")
    with as_role(conn, "maintai_api"):
        aid = scalar(conn, "SELECT alert_id FROM fn_alert_open(%s,'DATA_QUALITY','SYSTEM',NULL,%s,"
                           "gen_random_uuid())", (machine_id(conn, "CNCC0005"), rid))
    assert scalar(conn, "SELECT count(*) FROM briefs WHERE alert_id=%s", (aid,)) == 0


@pytest.mark.parametrize("stmt", [
    "INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id) VALUES ('brief.requested','brief',1)",
    "DELETE FROM outbox_events",
    "UPDATE outbox_events SET payload = '{}'",
])
@pytest.mark.parametrize("role", ["maintai_worker", "maintai_api", "maintai_analyst"])
def test_outbox_cannot_be_forged_or_erased(conn, role, stmt):
    with as_role(conn, role):
        conn.execute("SAVEPOINT s")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(stmt)
        conn.execute("ROLLBACK TO SAVEPOINT s")


def test_worker_can_claim_and_finish_event(conn):
    close_all_open_alerts(conn, "CNCC0006")
    with as_role(conn, "maintai_api"):
        aid, _ = open_alert(conn, "CNCC0006")
    ev = scalar(conn, "SELECT o.id FROM outbox_events o JOIN briefs b ON b.id=o.aggregate_id WHERE b.alert_id=%s",
                (aid,))
    with as_role(conn, "maintai_worker"):
        conn.execute("UPDATE outbox_events SET status='PROCESSING', locked_at=now(), locked_by='w1', "
                     "attempts=attempts+1 WHERE id=%s", (ev,))
        conn.execute("UPDATE outbox_events SET status='DONE', processed_at=now() WHERE id=%s", (ev,))
    assert scalar(conn, "SELECT status FROM outbox_events WHERE id=%s", (ev,)) == "DONE"


def test_dead_event_requires_error(conn):
    close_all_open_alerts(conn, "CNCC0007")
    with as_role(conn, "maintai_api"):
        aid, _ = open_alert(conn, "CNCC0007")
    ev = scalar(conn, "SELECT o.id FROM outbox_events o JOIN briefs b ON b.id=o.aggregate_id WHERE b.alert_id=%s",
                (aid,))
    with as_role(conn, "maintai_worker"):
        conn.execute("SAVEPOINT s")
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE outbox_events SET status='DEAD', processed_at=now() WHERE id=%s", (ev,))
        conn.execute("ROLLBACK TO SAVEPOINT s")
