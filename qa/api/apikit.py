"""Hằng số và helper dùng chung cho test API (xem docstring của conftest.py)."""
from __future__ import annotations

import os
import time

import httpx

import pytest

BASE = os.environ.get("QA_API_BASE_URL", "http://localhost:8080").rstrip("/")
SUP_USER = os.environ.get("QA_SUP_USER", "truongca.a")
SUP_PASS = os.environ.get("QA_SUP_PASS", "maintai123")
TECH_PHONE = os.environ.get("QA_TECH_PHONE", "0900000001")
TECH2_PHONE = os.environ.get("QA_TECH2_PHONE", "0900000002")
OTP_CODE = os.environ.get("QA_OTP_CODE", "123456")   # OTP_DEV_CODE, chỉ khi APP_ENV=dev
INGEST_KEY = os.environ.get("QA_INGEST_KEY", "mk_ingest_demo_7f3a9c2e5b1d4f60")


class NginxRateLimitRetry(httpx.HTTPTransport):
    """Lùi lại rồi gửi lại khi nginx trả 429 (limit_req 30 r/s mỗi IP, xem deploy/nginx/default.conf).

    Cả bộ test chạy từ một IP và nhanh hơn người dùng thật nhiều, nên trên runner CI nhanh nó vượt giới hạn
    và mọi request sau đó bị chặn. 429 của nginx là trang HTML; 429 của backend (cooldown OTP, chống dò mã) là
    JSON và được trả nguyên cho test, vì đó là hành vi đang được kiểm.
    """
    retries = 0  # tổng số lần phải gửi lại trong phiên, in ở cuối báo cáo

    def __init__(self, attempts: int = 8, **kwargs):
        super().__init__(**kwargs)
        self.attempts = attempts

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        request.read()  # giữ thân request để gửi lại được
        for attempt in range(self.attempts):
            response = super().handle_request(request)
            if response.status_code != 429 or "text/html" not in response.headers.get("content-type", ""):
                return response
            response.read()
            response.close()
            NginxRateLimitRetry.retries += 1
            time.sleep(min(0.25 * 2 ** attempt, 4.0))  # 0,25 s → 4 s: đủ để bucket 30 r/s xả bớt
        return super().handle_request(request)


def api_client(base_url: str, **kwargs) -> httpx.Client:
    """httpx.Client dùng chung cho qa/api: base_url + gửi lại khi bị nginx giới hạn tốc độ."""
    return httpx.Client(base_url=base_url, timeout=15, transport=NginxRateLimitRetry(), **kwargs)


def reachable_error() -> str | None:
    try:
        r = httpx.get(f"{BASE}/api/health", timeout=3)
        return None if r.status_code < 500 else f"/api/health trả {r.status_code}"
    except httpx.HTTPError as exc:
        return f"không kết nối được {BASE}: {exc.__class__.__name__}"


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def tech_login(client, phone: str) -> str:
    if not OTP_CODE:
        pytest.skip("chưa đặt QA_OTP_CODE (OTP_DEV_CODE của backend)")
    r = client.post("/api/auth/technician/otp", json={"phone": phone})
    if r.status_code == 429:          # cooldown 30 s giữa hai lần xin mã (chạy lại test liên tiếp)
        import time
        time.sleep(31)
        r = client.post("/api/auth/technician/otp", json={"phone": phone})
    assert r.status_code in (200, 204), r.text
    r = client.post("/api/auth/technician/verify", json={"phone": phone, "code": OTP_CODE})
    assert r.status_code == 200, f"xác thực OTP thất bại: {r.status_code} {r.text}"
    return r.json()["accessToken"]


def checklist_ids(client, token: str, alert_id: str) -> list[str]:
    r = client.get(f"/api/alerts/{alert_id}/checklist", headers=bearer(token))
    assert r.status_code == 200, r.text
    return [i["id"] for i in r.json()["items"]]
