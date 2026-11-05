"""Fixture DB: PostgreSQL 16 tạm trong Docker, áp migrations + seed, huỷ sau phiên test.

Biến môi trường:
  QA_DATABASE_URL   dùng DB có sẵn (đã migrate + seed) thay vì dựng container.
                    Phải là superuser, vì test dùng SET ROLE để giả lập maintai_api/worker/analyst.
  QA_PG_IMAGE       image Docker (mặc định postgres:16).
  QA_KEEP_DB=1      giữ container sau khi chạy để điều tra.
"""
from __future__ import annotations

import os
import subprocess
import time
import uuid

import psycopg
import pytest

from dbkit import PgInstance, migration_files, seed_files


def _docker(*args: str, check: bool = True) -> str:
    out = subprocess.run(["docker", *args], capture_output=True, text=True, timeout=120)
    if check and out.returncode != 0:
        raise RuntimeError(f"docker {' '.join(args)} lỗi: {out.stderr.strip()}")
    return out.stdout.strip()


@pytest.fixture(scope="session")
def pg() -> PgInstance:
    url = os.environ.get("QA_DATABASE_URL")
    if url:
        yield PgInstance(url=url, container=None)
        return

    try:
        _docker("version", "--format", "{{.Server.Version}}")
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"Docker không khả dụng: {exc}")

    name = f"maintai-qa-{uuid.uuid4().hex[:8]}"
    image = os.environ.get("QA_PG_IMAGE", "postgres:16")
    _docker("run", "-d", "--name", name, "-e", "POSTGRES_PASSWORD=qa", "-e", "POSTGRES_DB=maintai",
            "-p", "127.0.0.1::5432", image)
    inst = None
    try:
        port = _docker("port", name, "5432").splitlines()[0].rsplit(":", 1)[1]
        inst = PgInstance(url=f"postgresql://postgres:qa@127.0.0.1:{port}/maintai", container=name)
        deadline = time.time() + 90
        while True:
            # pg_isready có thể báo sẵn sàng lúc initdb còn chạy server tạm: thử kết nối thật qua TCP.
            try:
                with inst.connect(connect_timeout=2) as c:
                    c.execute("select 1")
                break
            except psycopg.OperationalError:
                if time.time() > deadline:
                    raise
                time.sleep(1)
        time.sleep(1)
        for f in migration_files() + seed_files():
            res = inst.psql_file(f)
            if res.returncode != 0:
                raise RuntimeError(f"Áp {f.name} thất bại:\n{res.stderr.decode('utf-8', 'replace')}")
        yield inst
    finally:
        if os.environ.get("QA_KEEP_DB") == "1" and inst:
            print(f"\n[qa] Giữ container {name}: {inst.url}")
        else:
            _docker("rm", "-f", name, check=False)


@pytest.fixture
def conn(pg):
    """Kết nối superuser trong một transaction, luôn ROLLBACK khi kết thúc test."""
    c = pg.connect()
    try:
        yield c
    finally:
        c.rollback()
        c.close()


@pytest.fixture
def connect(pg):
    """Factory kết nối autocommit cho test cần commit thật (đồng thời). Tự đóng khi xong."""
    opened: list[psycopg.Connection] = []

    def _open(autocommit: bool = True) -> psycopg.Connection:
        c = pg.connect(autocommit=autocommit)
        opened.append(c)
        return c

    yield _open
    for c in opened:
        c.close()
