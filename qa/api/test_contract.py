"""Hình dạng response khớp fe/src/domain.ts."""
from __future__ import annotations

import pytest

from apikit import bearer
from schemas import check_alert, check_brief, check_machine, check_work_order


def test_machines_shape(client, sup_token):
    r = client.get("/api/machines", headers=bearer(sup_token))
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list) and len(data) >= 47
    errs = [e for m in data for e in check_machine(m)]
    assert errs == [], errs[:20]
    assert len({m["id"] for m in data}) == len(data), "trùng id máy"


def test_alerts_shape(client, sup_token):
    r = client.get("/api/alerts", headers=bearer(sup_token))
    assert r.status_code == 200
    errs = [e for a in r.json() for e in check_alert(a)]
    assert errs == [], errs[:20]


def test_work_orders_shape(client, sup_token):
    r = client.get("/api/work-orders", headers=bearer(sup_token))
    assert r.status_code == 200
    errs = [e for w in r.json() for e in check_work_order(w)]
    assert errs == [], errs[:20]


def test_alert_references_existing_machine(client, sup_token):
    machines = {m["id"] for m in client.get("/api/machines", headers=bearer(sup_token)).json()}
    orphans = [a["id"] for a in client.get("/api/alerts", headers=bearer(sup_token)).json()
               if a["machineId"] not in machines]
    assert orphans == []


def test_technician_sees_only_own_area_work_orders(client, tech_token, sup_token):
    me = client.get("/api/work-orders", headers=bearer(tech_token)).json()
    areas = {w["area"] for w in me}
    assert len(areas) <= 1, f"KTV thấy việc của nhiều khu: {areas}"


def test_brief_shape_and_no_dangling_citation(client, sup_token):
    wos = client.get("/api/work-orders", headers=bearer(sup_token)).json()
    if not wos:
        pytest.skip("chưa có lệnh công việc")
    r = client.get(f"/api/work-orders/{wos[0]['id']}/maintenance-brief", headers=bearer(sup_token))
    assert r.status_code in (200, 202, 404), r.text
    if r.status_code == 200:
        errs = check_brief(r.json())
        assert errs == [], errs


@pytest.mark.parametrize("path", ["/api/work-orders/CV-99999999/maintenance-brief",
                                  "/api/work-orders/khong-hop-le/maintenance-brief"])
def test_unknown_work_order_is_404(client, sup_token, path):
    assert client.get(path, headers=bearer(sup_token)).status_code in (404, 422)


def test_error_body_does_not_leak_internals(client, sup_token):
    r = client.post("/api/alerts/CB-99999999/escalate", json={"note": "x"}, headers=bearer(sup_token))
    assert r.status_code in (404, 422)
    text = r.text.lower()
    for leak in ("traceback", "psycopg", "sqlstate", "select ", "constraint", "maintai_api",
                 "exception", "org.springframework", "java.", "jdbc", "hibernate", "at com.", "\"trace\""):
        assert leak not in text, f"lộ chi tiết nội bộ: {leak!r} trong {r.text[:200]}"
