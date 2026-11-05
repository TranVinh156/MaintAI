"""Kiểm thử black-box API theo hợp đồng fe/README.md + fe/src/domain.ts.

Biến môi trường (mặc định khớp db/seed/mock_data.sql):
  QA_API_BASE_URL     http://localhost:8080   (nginx; gọi thẳng api: http://localhost:8000)
  QA_SUP_USER/PASS    truongca.a / maintai123
  QA_TECH_PHONE       0900000001  (ktv.an, Khu A)
  QA_TECH2_PHONE      0900000002  (ktv.giang, Khu B)
  QA_OTP_CODE         123456 = OTP_DEV_CODE của backend (chỉ hiệu lực khi APP_ENV=dev)
  QA_INGEST_KEY       mk_ingest_demo_7f3a9c2e5b1d4f60
Toàn bộ thư mục bị bỏ qua nếu không gọi được API.
"""
from __future__ import annotations

import uuid

import pytest

from apikit import BASE, SUP_PASS, SUP_USER, TECH2_PHONE, TECH_PHONE, NginxRateLimitRetry, api_client, reachable_error, tech_login

_why = reachable_error()
if _why:
    collect_ignore_glob = ["test_*.py"]
    print(f"[qa] Bỏ qua kiểm thử API — {_why}")


@pytest.fixture(scope="session")
def client():
    with api_client(BASE, headers={"X-Trace-Id": str(uuid.uuid4())}) as c:
        yield c


def pytest_terminal_summary(terminalreporter):
    if NginxRateLimitRetry.retries:
        terminalreporter.write_line(f"[qa] nginx giới hạn tốc độ: đã gửi lại {NginxRateLimitRetry.retries} request (429)")


@pytest.fixture(scope="session")
def sup_token(client) -> str:
    r = client.post("/api/auth/supervisor/login", json={"username": SUP_USER, "password": SUP_PASS})
    assert r.status_code == 200, f"đăng nhập trưởng ca thất bại: {r.status_code} {r.text}"
    return r.json()["accessToken"]


@pytest.fixture(scope="session")
def tech_token(client) -> str:
    return tech_login(client, TECH_PHONE)


@pytest.fixture(scope="session")
def tech2_token(client) -> str:
    return tech_login(client, TECH2_PHONE)


@pytest.fixture(scope="session")
def colleague_token(client) -> str:
    """KTV thứ hai CÙNG Khu A với ktv.an (Phan Thanh Bình) — kiểm quyền giữa đồng nghiệp."""
    return tech_login(client, "0900000005")
