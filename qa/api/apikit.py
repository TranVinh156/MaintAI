"""Hằng số và helper dùng chung cho test API (xem docstring của conftest.py)."""
from __future__ import annotations

import os

import httpx

import pytest

BASE = os.environ.get("QA_API_BASE_URL", "http://localhost:8080").rstrip("/")
SUP_USER = os.environ.get("QA_SUP_USER", "truongca.a")
SUP_PASS = os.environ.get("QA_SUP_PASS", "maintai123")
TECH_PHONE = os.environ.get("QA_TECH_PHONE", "0900000001")
TECH2_PHONE = os.environ.get("QA_TECH2_PHONE", "0900000002")
OTP_CODE = os.environ.get("QA_OTP_CODE", "123456")   # OTP_DEV_CODE, chỉ khi APP_ENV=dev
INGEST_KEY = os.environ.get("QA_INGEST_KEY", "mk_ingest_demo_7f3a9c2e5b1d4f60")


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
