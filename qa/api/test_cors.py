"""CORS / same-origin như trình duyệt thật (header Origin).

Bug do người dùng phát hiện 2026-11-04: qua Nginx, đăng nhập trên trình duyệt bị 403 "Invalid CORS request"
vì Nginx ghi đè Host làm mất cổng. httpx mặc định không gửi Origin nên các test khác không bắt được.
"""
from __future__ import annotations

from urllib.parse import urlsplit

import pytest

from apikit import BASE, SUP_PASS, SUP_USER, api_client, bearer

EVIL = "http://evil.example.com"
LOGIN = {"username": SUP_USER, "password": SUP_PASS}


def same_origin_bases() -> list[str]:
    """BASE và biến thể localhost <-> 127.0.0.1 của nó (trình duyệt dùng cả hai)."""
    u = urlsplit(BASE)
    port = f":{u.port}" if u.port else ""
    hosts = {u.hostname}
    if u.hostname in ("localhost", "127.0.0.1"):
        hosts |= {"localhost", "127.0.0.1"}
    return [f"{u.scheme}://{h}{port}" for h in sorted(hosts)]


@pytest.fixture(params=same_origin_bases())
def origin_client(request):
    """Client gọi tới đúng origin mà nó tự xưng (same-origin, như trang FE do Nginx phục vụ)."""
    with api_client(request.param, headers={"Origin": request.param}) as c:
        yield c


def test_same_origin_login_ok(origin_client):
    r = origin_client.post("/api/auth/supervisor/login", json=LOGIN)
    assert r.status_code == 200, f"{origin_client.base_url}: {r.status_code} {r.text[:200]}"


def test_same_origin_get_and_post_ok(origin_client):
    tok = origin_client.post("/api/auth/supervisor/login", json=LOGIN).json()["accessToken"]
    assert origin_client.get("/api/alerts", headers=bearer(tok)).status_code == 200
    # POST có thân JSON tới endpoint thật: lỗi nghiệp vụ (404/422) được, 403 CORS thì không.
    r = origin_client.post("/api/alerts/CB-99999999/escalate", json={"note": "x"}, headers=bearer(tok))
    assert r.status_code != 403, r.text
    assert "cors" not in r.text.lower()


def test_same_origin_technician_otp_ok(origin_client):
    r = origin_client.post("/api/auth/technician/otp", json={"phone": "0900000008"})
    assert r.status_code in (204, 429), f"{r.status_code} {r.text[:200]}"


@pytest.mark.parametrize("method,path,body", [
    ("POST", "/api/auth/supervisor/login", LOGIN),
    ("POST", "/api/auth/technician/otp", {"phone": "0900000009"}),
    ("GET", "/api/alerts", None),
])
def test_foreign_origin_rejected(client, method, path, body):
    r = client.request(method, path, json=body, headers={"Origin": EVIL})
    assert r.status_code == 403, f"{method} {path} từ {EVIL}: {r.status_code}"
    assert r.headers.get("Access-Control-Allow-Origin") in (None, "")


def test_foreign_origin_preflight_not_allowed(client):
    r = client.options("/api/auth/supervisor/login", headers={
        "Origin": EVIL, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization"})
    assert r.headers.get("Access-Control-Allow-Origin") in (None, "")


def test_allow_origin_is_never_wildcard(client, sup_token):
    for origin in same_origin_bases() + ["http://localhost:5173"]:
        r = client.get("/api/alerts", headers={**bearer(sup_token), "Origin": origin})
        assert r.headers.get("Access-Control-Allow-Origin") != "*"


# Proxy TLS đứng trước Nginx (Tailscale Funnel, Cloudflare Tunnel...): trình duyệt gửi Origin https://<host>, Nginx chỉ
# nhận HTTP. Bug 2026-11-05: Nginx ghi đè X-Forwarded-Proto bằng $scheme (= http) nên Spring thấy lệch scheme và trả 403
# "Invalid CORS request" cho mọi POST khi public hệ thống qua HTTPS.
PROXY_HOST = "maintai-demo.example.ts.net"
PROXY_HEADERS = {"Host": PROXY_HOST, "X-Forwarded-Proto": "https", "X-Forwarded-Host": PROXY_HOST}


def test_behind_https_proxy_same_origin_ok(client):
    h = {**PROXY_HEADERS, "Origin": f"https://{PROXY_HOST}"}
    r = client.post("/api/auth/supervisor/login", json=LOGIN, headers=h)
    assert r.status_code == 200, f"{r.status_code} {r.text[:200]}"
    tok = r.json()["accessToken"]
    r = client.post("/api/alerts/CB-99999999/escalate", json={"note": "x"}, headers={**h, **bearer(tok)})
    assert r.status_code != 403 and "cors" not in r.text.lower(), f"{r.status_code} {r.text[:200]}"


def test_behind_https_proxy_foreign_origin_still_rejected(client):
    r = client.post("/api/auth/supervisor/login", json=LOGIN, headers={**PROXY_HEADERS, "Origin": EVIL})
    assert r.status_code == 403, r.status_code
    # Lệch scheme (http vs https) cùng host vẫn là khác origin.
    r = client.post("/api/auth/supervisor/login", json=LOGIN, headers={**PROXY_HEADERS, "Origin": f"http://{PROXY_HOST}"})
    assert r.status_code == 403, r.status_code


def test_vite_dev_origin_preflight_allowed(client):
    """FE chạy `npm run dev` (5173) gọi thẳng API: CORS_ORIGINS mặc định phải cho phép."""
    r = client.options("/api/auth/supervisor/login", headers={
        "Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type"})
    assert r.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173", dict(r.headers)
