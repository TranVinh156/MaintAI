"""Luồng nghiệp vụ đầu-cuối qua API: ingest -> cảnh báo -> giao việc -> KTV xử lý -> đóng.

Bản ghi kích hoạt luật HDF (Delta T < 8.6 K và tốc độ < 1380 rpm) để có cảnh báo
bất kể model trả gì (doer-checker). Mỗi test dùng một máy trống riêng, giao việc cho Khu A
(KTV ktv.an) và tự đóng cảnh báo khi kết thúc.
"""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from apikit import INGEST_KEY, bearer, checklist_ids
from schemas import check_work_order

HDF_VALUES = {"airTemperatureK": 302.0, "processTemperatureK": 309.0, "rotationalSpeedRpm": 1300,
              "torqueNm": 60.0, "toolWearMin": 50}
_seq = int(time.time() * 1000)


def ingest_payload(machine: str, values: dict | None = None, seq: int | None = None) -> dict:
    """Một chỗ duy nhất định nghĩa payload ingest: chỉnh ở đây nếu backend chốt khác."""
    global _seq
    _seq += 1
    return {"machineId": machine, "seq": seq if seq is not None else _seq, "values": values or HDF_VALUES}


def ingest(client, machine, values=None, seq=None, key=INGEST_KEY):
    return client.post("/api/ingest", json=ingest_payload(machine, values, seq), headers={"X-API-Key": key})


def open_alerts_for(client, token, machine):
    return [a for a in client.get("/api/alerts", headers=bearer(token)).json()
            if a["machineId"] == machine and a["status"] not in ("closed", "false-alarm")]


CLEANUP_REASON = "QA tự động: dọn dữ liệu kiểm thử"


def close_alert(client, sup_token, tech_token, alert_id):
    """Đưa cảnh báo về trạng thái đóng qua đúng luồng API (giao Khu A -> KTV Khu A tiếp nhận -> cảnh báo sai).

    Dữ liệu QA nhận diện được qua additionalInstructions = 'QA tự động' và lý do CLEANUP_REASON.
    """
    alert = next((a for a in client.get("/api/alerts", headers=bearer(sup_token)).json() if a["id"] == alert_id), None)
    if not alert or alert["status"] in ("closed", "false-alarm"):
        return
    wo = next((w for w in client.get("/api/work-orders", headers=bearer(sup_token)).json()
               if w["alertId"] == alert_id and w["status"] in ("Chờ tiếp nhận", "Đang xử lý")), None)
    if wo is None:
        r = assign(client, sup_token, alert_id)
        if r.status_code not in (200, 201):
            return
        wo = r.json()
    if wo["status"] == "Chờ tiếp nhận":
        client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    client.post(f"/api/work-orders/{wo['id']}/false-alert", headers=bearer(tech_token),
                json={"reason": CLEANUP_REASON})


@pytest.fixture
def fresh_alert(client, sup_token, tech_token):
    """Một máy (bất kỳ khu) chưa có cảnh báo mở; ingest bản ghi HDF; trả alert (dict).

    Việc luôn được giao cho Khu A (khu xử lý có thể khác khu của máy) để KTV ktv.an thao tác.
    Sau test, cảnh báo được đóng lại để máy trống cho lần chạy sau.
    """
    machines = client.get("/api/machines", headers=bearer(sup_token)).json()
    busy = {a["machineId"] for a in client.get("/api/alerts", headers=bearer(sup_token)).json()
            if a["status"] not in ("closed", "false-alarm")}
    free = [m["id"] for m in machines if m["id"] not in busy and m["status"] != "off-hours"]
    if not free:
        pytest.skip("không còn máy trống cảnh báo")
    machine = free[-1]
    r = ingest(client, machine)
    assert r.status_code in (200, 201, 202), f"ingest lỗi {r.status_code}: {r.text}"
    alert = None
    for _ in range(20):
        found = open_alerts_for(client, sup_token, machine)
        if found:
            alert = found[0]
            break
        time.sleep(0.5)
    if alert is None:
        pytest.fail(f"bản ghi HDF trên {machine} không sinh cảnh báo")
    yield alert
    close_alert(client, sup_token, tech_token, alert["id"])


def assign(client, token, alert_id, area="Khu A", ids=None):
    if ids is None:
        ids = checklist_ids(client, token, alert_id)
    return client.post(f"/api/alerts/{alert_id}/assign", headers=bearer(token),
                       json={"area": area, "title": "Kiểm tra tản nhiệt", "checklistIds": ids,
                             "additionalInstructions": "QA tự động"})


# ---------------------------------------------------------------------------
# Ingest
# ---------------------------------------------------------------------------
def test_ingest_requires_api_key(client):
    assert ingest(client, "CNCA0001", key="").status_code == 401
    assert ingest(client, "CNCA0001", key="mk_ingest_demo_0000000000000000").status_code == 401


def test_ingest_user_token_is_not_api_key(client, sup_token):
    r = client.post("/api/ingest", json=ingest_payload("CNCA0001"), headers=bearer(sup_token))
    assert r.status_code == 401


def test_ingest_is_idempotent(client):
    p = ingest_payload("CNCA0002", {**HDF_VALUES, "toolWearMin": 10, "rotationalSpeedRpm": 1500,
                                  "processTemperatureK": 312.0})
    h = {"X-API-Key": INGEST_KEY}
    a, b = client.post("/api/ingest", json=p, headers=h), client.post("/api/ingest", json=p, headers=h)
    assert a.status_code in (200, 201, 202) and b.status_code in (200, 201, 202), (a.text, b.text)
    ja, jb = a.json(), b.json()
    assert ja["readingId"] == jb["readingId"]
    core = ("mode", "riskScore", "alertLevel", "modelVersion")
    assert {k: ja["prediction"].get(k) for k in core} == {k: jb["prediction"].get(k) for k in core}
    assert jb.get("duplicate") is True


@pytest.mark.bug("QA-API-01")
def test_ingest_replay_returns_same_result_as_first_call(client):
    """'Gửi lại trả kết quả đã lưu': bản phát lại phải giống lần đầu (trừ cờ duplicate),
    gồm failureTypeScores, ruleHits và alert. Hiện bản phát lại thiếu ba trường này."""
    p = ingest_payload("CNCA0008", {**HDF_VALUES, "rotationalSpeedRpm": 1500, "processTemperatureK": 312.0})
    h = {"X-API-Key": INGEST_KEY}
    ja = client.post("/api/ingest", json=p, headers=h).json()
    jb = client.post("/api/ingest", json=p, headers=h).json()
    ja.pop("duplicate", None)
    jb.pop("duplicate", None)
    assert ja == jb


def test_ingest_concurrent_retry_is_idempotent(client):
    """Simulator gửi lại song song cùng (máy, seq): mọi lần đều thành công, không 409/500."""
    p = ingest_payload("CNCA0003", {**HDF_VALUES, "rotationalSpeedRpm": 1500, "processTemperatureK": 312.0})
    with ThreadPoolExecutor(6) as ex:
        codes = list(ex.map(lambda _: client.post("/api/ingest", json=p,
                                                  headers={"X-API-Key": INGEST_KEY}).status_code, range(6)))
    assert set(codes) <= {200, 201, 202}, codes


def test_ingest_rejects_label_leak(client):
    p = ingest_payload("CNCA0004")
    p["values"] = {**p["values"], "Machine failure": 1}
    assert client.post("/api/ingest", json=p, headers={"X-API-Key": INGEST_KEY}).status_code == 422


@pytest.mark.parametrize("extra", [
    {"batch": [{"Machine failure": 1}]},
    {"meta": {"history": [{"TWF": 1}]}},
])
def test_ingest_rejects_label_nested_in_list(client, extra):
    """Hồi quy QA-BE-01: nhãn nằm trong mảng cũng phải bị chặn, không được lưu vào raw."""
    p = {**ingest_payload("CNCA0004"), **extra}
    r = client.post("/api/ingest", json=p, headers={"X-API-Key": INGEST_KEY})
    assert r.status_code in (400, 422), f"{r.status_code}: {r.text}"


def test_ingest_with_optional_fields(client):
    from datetime import datetime, timezone
    p = {**ingest_payload("CNCA0006", {**HDF_VALUES, "rotationalSpeedRpm": 1500, "processTemperatureK": 312.0}),
         "measuredAt": datetime.now(timezone.utc).isoformat(), "sourceRowId": 42}
    r = client.post("/api/ingest", json=p, headers={"X-API-Key": INGEST_KEY})
    assert r.status_code in (200, 201, 202), r.text


@pytest.mark.parametrize("patch", [
    {"measuredAt": "không-phải-ngày"}, {"seq": -1}, {"seq": "abc"}, {"machineId": None},
    {"values": "chuỗi"}, {"sourceRowId": "x"},
])
def test_ingest_malformed_is_4xx_not_500(client, patch):
    p = {**ingest_payload("CNCA0007"), **patch}
    r = client.post("/api/ingest", json=p, headers={"X-API-Key": INGEST_KEY})
    assert 400 <= r.status_code < 500, f"{patch}: {r.status_code} {r.text[:200]}"


def test_ingest_unknown_machine(client):
    assert ingest(client, "CNCA9999").status_code == 404


def test_invalid_reading_is_stored_not_500_and_never_normal(client, sup_token):
    """FR-08: dữ liệu lỗi không bao giờ rơi về 'Bình thường'."""
    bad = {**HDF_VALUES, "torqueNm": "NaN", "rotationalSpeedRpm": None}
    r = ingest(client, "CNCA0005", bad)
    assert r.status_code in (200, 201, 202, 422), r.text
    m = next(m for m in client.get("/api/machines", headers=bearer(sup_token)).json() if m["id"] == "CNCA0005")
    assert m["prediction"] != "Bình thường"


# ---------------------------------------------------------------------------
# Vòng đời
# ---------------------------------------------------------------------------
def test_full_lifecycle_assign_ack_complete(client, sup_token, tech_token, fresh_alert):
    aid = fresh_alert["id"]
    assert fresh_alert["status"] == "new"
    r = assign(client, sup_token, aid)
    assert r.status_code in (200, 201), r.text
    wo = r.json()
    assert check_work_order(wo) == []
    assert wo["status"] == "Chờ tiếp nhận" and wo["alertId"] == aid

    a = next(x for x in client.get("/api/alerts", headers=bearer(sup_token)).json() if x["id"] == aid)
    assert a["status"] == "pending" and a.get("assignedArea") == "Khu A"

    r = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "Đang xử lý"

    r = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(tech_token),
                    json={"result": "Vệ sinh quạt tản nhiệt", "completedChecklist": [c["id"] for c in wo["checklist"]]})
    assert r.status_code == 200, r.text
    done = r.json()
    assert done["status"] == "Đã hoàn tất" and done["result"] == "Vệ sinh quạt tản nhiệt"
    assert all(c["completed"] for c in done["checklist"])
    a = next(x for x in client.get("/api/alerts", headers=bearer(sup_token)).json() if x["id"] == aid)
    assert a["status"] == "closed"


def test_false_alert_flow(client, sup_token, tech_token, fresh_alert):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    r = client.post(f"/api/work-orders/{wo['id']}/false-alert", headers=bearer(tech_token),
                    json={"reason": "Kiểm tra kỹ, không thấy bất thường"})
    assert r.status_code == 204, r.text
    a = next(x for x in client.get("/api/alerts", headers=bearer(sup_token)).json() if x["id"] == fresh_alert["id"])
    assert a["status"] == "false-alarm"


@pytest.mark.parametrize("reason", ["", "   "])
def test_false_alert_requires_reason(client, sup_token, tech_token, fresh_alert, reason):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    r = client.post(f"/api/work-orders/{wo['id']}/false-alert", headers=bearer(tech_token), json={"reason": reason})
    assert r.status_code in (400, 422)


def test_escalate_then_assign(client, sup_token, fresh_alert):
    r = client.post(f"/api/alerts/{fresh_alert['id']}/escalate", headers=bearer(sup_token),
                    json={"note": "Cần quản lý xem"})
    assert r.status_code == 204, r.text
    a = next(x for x in client.get("/api/alerts", headers=bearer(sup_token)).json() if x["id"] == fresh_alert["id"])
    assert a["status"] == "escalated"
    assert assign(client, sup_token, fresh_alert["id"]).status_code in (200, 201)


def test_double_assign_conflict(client, sup_token, fresh_alert):
    assert assign(client, sup_token, fresh_alert["id"]).status_code in (200, 201)
    assert assign(client, sup_token, fresh_alert["id"]).status_code in (409, 422)


def test_concurrent_assign_exactly_one_wins(client, sup_token, fresh_alert):
    ids = checklist_ids(client, sup_token, fresh_alert["id"])
    with ThreadPoolExecutor(5) as ex:
        codes = list(ex.map(lambda _: assign(client, sup_token, fresh_alert["id"], ids=ids).status_code, range(5)))
    assert sum(c in (200, 201) for c in codes) == 1, codes
    assert 500 not in codes, codes


def test_acknowledge_is_idempotent_for_same_tech_and_conflicts_for_another(
        client, sup_token, tech_token, colleague_token, fresh_alert):
    """Cùng KTV bấm lại (mạng chập chờn) => 200, không đổi gì; KTV khác cùng khu => 409."""
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    first = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    again = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    assert first.status_code == 200 and again.status_code == 200
    assert again.json()["status"] == "Đang xử lý"
    r = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(colleague_token))
    assert r.status_code == 409


def _in_progress_by(client, sup_token, tech_token, alert_id) -> dict:
    wo = assign(client, sup_token, alert_id).json()
    r = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    assert r.status_code == 200, r.text
    return wo


@pytest.mark.parametrize("action", ["complete", "false-alert"])
def test_colleague_cannot_finish_work_taken_by_another(client, sup_token, tech_token, colleague_token,
                                                     fresh_alert, action):
    """QA-API-03 (quyền): chỉ người đã tiếp nhận hoặc trưởng ca mới kết thúc được lệnh; KTV khác cùng khu => 403."""
    wo = _in_progress_by(client, sup_token, tech_token, fresh_alert["id"])
    body = ({"result": "xong", "completedChecklist": [c["id"] for c in wo["checklist"]]}
            if action == "complete" else {"reason": "Không thấy bất thường"})
    r = client.post(f"/api/work-orders/{wo['id']}/{action}", headers=bearer(colleague_token), json=body)
    assert r.status_code == 403, f"{action}: {r.status_code} {r.text}"
    after = next(w for w in client.get("/api/work-orders", headers=bearer(sup_token)).json() if w["id"] == wo["id"])
    assert after["status"] == "Đang xử lý", "lệnh bị đổi trạng thái dù trả lỗi"


def test_shift_lead_can_finish_work_taken_by_technician(client, sup_token, tech_token, fresh_alert):
    wo = _in_progress_by(client, sup_token, tech_token, fresh_alert["id"])
    r = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(sup_token),
                    json={"result": "Trưởng ca đóng thay", "completedChecklist": [c["id"] for c in wo["checklist"]]})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "Đã hoàn tất"
    a = next(x for x in client.get("/api/alerts", headers=bearer(sup_token)).json() if x["id"] == fresh_alert["id"])
    assert a["status"] == "closed"


def test_false_alert_before_acknowledge_rejected(client, sup_token, tech_token, fresh_alert):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    r = client.post(f"/api/work-orders/{wo['id']}/false-alert", headers=bearer(tech_token),
                    json={"reason": "Không thấy bất thường"})
    assert r.status_code == 409, r.text


@pytest.mark.bug("QA-API-03")
def test_complete_before_acknowledge_rejected(client, sup_token, tech_token, fresh_alert):
    """Hoàn tất khi còn 'Chờ tiếp nhận' đang được chấp nhận: backend tự tiếp nhận ngầm,
    accepted_at = completed_at (thời gian xử lý = 0), bỏ qua bước 'Đang xử lý' của FE."""
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    r = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(tech_token),
                    json={"result": "x", "completedChecklist": [c["id"] for c in wo["checklist"]]})
    assert r.status_code in (409, 422)


def test_complete_requires_result(client, sup_token, tech_token, fresh_alert):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    r = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(tech_token),
                    json={"result": "  ", "completedChecklist": [c["id"] for c in wo["checklist"]]})
    assert r.status_code in (400, 422)


@pytest.mark.parametrize("which", ["none", "partial", "foreign"])
def test_complete_requires_every_checklist_item(client, sup_token, tech_token, fresh_alert, which):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    ids = [c["id"] for c in wo["checklist"]]
    sent = {"none": [], "partial": ids[:1], "foreign": ["check-999"]}[which]
    r = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(tech_token),
                    json={"result": "xong", "completedChecklist": sent})
    assert r.status_code == 422


def test_completed_work_order_cannot_reopen(client, sup_token, tech_token, fresh_alert):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech_token))
    done = client.post(f"/api/work-orders/{wo['id']}/complete", headers=bearer(tech_token),
                       json={"result": "xong", "completedChecklist": [c["id"] for c in wo["checklist"]]})
    assert done.status_code == 200, done.text
    for path, body in [("acknowledge", None), ("false-alert", {"reason": "x"}),
                       ("complete", {"result": "lần 2", "completedChecklist": []})]:
        r = client.post(f"/api/work-orders/{wo['id']}/{path}", headers=bearer(tech_token), json=body)
        assert r.status_code in (409, 422), f"{path} sau khi hoàn tất: {r.status_code}"


def test_technician_of_other_area_cannot_touch(client, sup_token, tech2_token, fresh_alert):
    """ktv.giang (Khu B) không được tiếp nhận việc giao cho Khu A."""
    wo = assign(client, sup_token, fresh_alert["id"], area="Khu A").json()
    r = client.post(f"/api/work-orders/{wo['id']}/acknowledge", headers=bearer(tech2_token))
    assert r.status_code in (403, 404)


def test_assign_to_unknown_area_rejected(client, sup_token, fresh_alert):
    assert assign(client, sup_token, fresh_alert["id"], area="Khu Z").status_code in (400, 404, 422)


def test_assign_with_foreign_checklist_id_rejected(client, sup_token, fresh_alert):
    r = assign(client, sup_token, fresh_alert["id"], ids=["check-999"])
    assert r.status_code in (400, 404, 422)


def test_assign_requires_checklist(client, sup_token, fresh_alert):
    assert assign(client, sup_token, fresh_alert["id"], ids=[]).status_code in (400, 422)


@pytest.mark.bug("QA-API-02")
def test_feedback_for_unknown_recommendation_is_rejected(client, sup_token, tech_token, fresh_alert):
    """recommendationId không thuộc brief của lệnh này đang bị bỏ qua âm thầm (204): KTV tưởng đã lưu."""
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    r = client.post(f"/api/work-orders/{wo['id']}/recommendation-feedback", headers=bearer(tech_token),
                    json={"items": [{"recommendationId": "khong-ton-tai", "decision": "accepted", "note": ""}]})
    assert r.status_code in (400, 404, 422)


def test_recommendation_feedback_validation(client, sup_token, tech_token, fresh_alert):
    wo = assign(client, sup_token, fresh_alert["id"]).json()
    url = f"/api/work-orders/{wo['id']}/recommendation-feedback"
    r = client.post(url, headers=bearer(tech_token),
                    json={"items": [{"recommendationId": "1", "decision": "maybe", "note": ""}]})
    assert r.status_code in (400, 422)
