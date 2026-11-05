"""Xác thực và phân quyền ở tầng HTTP."""
from __future__ import annotations

import pytest

from apikit import SUP_PASS, SUP_USER, TECH_PHONE, bearer

PROTECTED_GET = ["/api/machines", "/api/alerts", "/api/work-orders"]
SUPERVISOR_ONLY_POST = [
    ("/api/alerts/{alert}/assign", {"area": "Khu A", "title": "x", "checklistIds": [], "additionalInstructions": ""}),
    ("/api/alerts/{alert}/escalate", {"note": "x"}),
]


def test_health_is_public(client):
    assert client.get("/api/health").status_code == 200


@pytest.mark.parametrize("path", PROTECTED_GET)
def test_requires_token(client, path):
    assert client.get(path).status_code == 401


@pytest.mark.parametrize("path", PROTECTED_GET)
@pytest.mark.parametrize("token", ["garbage", "a.b.c", "Bearer", "x.y"])
def test_rejects_bad_token(client, path, token):
    assert client.get(path, headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_supervisor_login_ok(client):
    r = client.post("/api/auth/supervisor/login", json={"username": SUP_USER, "password": SUP_PASS})
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body.get("accessToken"), str) and body["accessToken"]
    assert isinstance(body.get("user", {}).get("name"), str)
    assert "password" not in r.text.lower() and "pbkdf2" not in r.text


def test_username_is_case_insensitive(client):
    """users_username_uq là index trên lower(username)."""
    r = client.post("/api/auth/supervisor/login", json={"username": SUP_USER.upper(), "password": SUP_PASS})
    assert r.status_code == 200


@pytest.mark.parametrize("body", [
    {"username": SUP_USER, "password": "sai-mat-khau"},
    {"username": "khong.ton.tai", "password": SUP_PASS},
    {"username": "' OR 1=1 --", "password": "x"},
    {"username": "ktv.an", "password": SUP_PASS},          # KTV không có mật khẩu
])
def test_supervisor_login_rejected(client, body):
    r = client.post("/api/auth/supervisor/login", json=body)
    assert r.status_code == 401, r.text


def test_wrong_username_and_wrong_password_look_identical(client):
    """Không cho dò tên đăng nhập qua thông báo lỗi."""
    a = client.post("/api/auth/supervisor/login", json={"username": SUP_USER, "password": "sai"})
    b = client.post("/api/auth/supervisor/login", json={"username": "khong.ton.tai", "password": "sai"})
    assert (a.status_code, a.json()) == (b.status_code, b.json())


@pytest.mark.parametrize("body", [{}, {"username": SUP_USER}, {"username": 1, "password": 2}, []])
def test_supervisor_login_malformed(client, body):
    assert client.post("/api/auth/supervisor/login", json=body).status_code in (400, 401, 422)


def test_otp_for_unknown_phone_does_not_error(client):
    r = client.post("/api/auth/technician/otp", json={"phone": "+84999999999"})
    # Không lộ số điện thoại có tồn tại hay không.
    assert r.status_code in (200, 204, 404, 422)


@pytest.mark.parametrize("phone,area", [
    ("0900000003", "Khu C"), ("+84900000004", "Khu D"), ("84900000005", "Khu A"), ("090 000 0006", "Khu A"),
])
def test_otp_accepts_common_phone_formats(client, phone, area):
    """FE gửi nguyên văn số người dùng gõ; DB lưu E.164. Mỗi dạng một KTV khác nhau để tránh cooldown 30 s."""
    from apikit import tech_login
    tok = tech_login(client, phone)
    me = client.get("/api/work-orders", headers=bearer(tok))
    assert me.status_code == 200
    assert all(w["area"] == area for w in me.json()), f"{phone} thấy việc ngoài {area}"


def test_otp_request_cooldown(client):
    client.post("/api/auth/technician/otp", json={"phone": "0900000007"})
    assert client.post("/api/auth/technician/otp", json={"phone": "0900000007"}).status_code == 429


def test_otp_wrong_code_rejected(client):
    client.post("/api/auth/technician/otp", json={"phone": TECH_PHONE})
    r = client.post("/api/auth/technician/verify", json={"phone": TECH_PHONE, "code": "000000x"})
    assert r.status_code in (400, 401, 422)


def test_otp_bruteforce_is_limited_not_500(client):
    """attempt_count có CHECK <= 10 trong DB: vượt giới hạn phải ra 401/429, không phải 500."""
    phone = "0900000016"   # KTV dành riêng cho test này: có thể bị khoá sau khi dò mã
    client.post("/api/auth/technician/otp", json={"phone": phone})
    codes = [client.post("/api/auth/technician/verify", json={"phone": phone, "code": f"{i:06d}"}).status_code
             for i in range(900000, 900015)]
    assert 500 not in codes, codes
    assert codes[-1] in (401, 429), codes


def test_technician_cannot_assign_or_escalate(client, tech_token, sup_token):
    alerts = client.get("/api/alerts", headers=bearer(sup_token)).json()
    if not alerts:
        pytest.skip("chưa có cảnh báo")
    aid = alerts[0]["id"]
    from apikit import checklist_ids
    SUPERVISOR_ONLY_POST[0][1]["checklistIds"] = checklist_ids(client, sup_token, aid)
    for path, body in SUPERVISOR_ONLY_POST:
        r = client.post(path.format(alert=aid), json=body, headers=bearer(tech_token))
        assert r.status_code == 403, f"{path}: {r.status_code}"


def test_token_in_query_string_only_for_sse(client, sup_token):
    """Token trong URL lộ vào log truy cập; chỉ nên chấp nhận ở /api/events/stream."""
    r = client.get("/api/alerts", params={"access_token": sup_token})
    assert r.status_code == 401
