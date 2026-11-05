"""Tiện ích DB dùng chung cho các test (không chứa fixture)."""
from __future__ import annotations

import subprocess
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import psycopg
import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
DB_DIR = REPO_ROOT / "db"
SEED_ORDER = ["reference_data.sql", "demo_data.sql", "mock_data.sql"]


def migration_files() -> list[Path]:
    def version(p: Path) -> int:
        return int(p.name.split("__", 1)[0].lstrip("Vv"))
    return sorted((DB_DIR / "migrations").glob("V*.sql"), key=version)


def seed_files() -> list[Path]:
    seed_dir = DB_DIR / "seed"
    known = [seed_dir / n for n in SEED_ORDER if (seed_dir / n).exists()]
    extra = sorted(p for p in seed_dir.glob("*.sql") if p.name not in SEED_ORDER)
    return known + extra


@dataclass
class PgInstance:
    url: str
    container: str | None  # None khi dùng QA_DATABASE_URL

    def psql_file(self, path: Path) -> subprocess.CompletedProcess:
        """Chạy một file SQL bằng psql trong container (hỗ trợ meta-command như \\gset)."""
        if self.container is None:
            pytest.skip("cần chế độ Docker để chạy psql")
        with open(path, "rb") as fh:
            return subprocess.run(
                ["docker", "exec", "-i", self.container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
                 "-U", "postgres", "-d", "maintai"],
                stdin=fh, capture_output=True, timeout=300,
            )

    def connect(self, **kw) -> psycopg.Connection:
        return psycopg.connect(self.url, **kw)


# ---------------------------------------------------------------------------
# Helper nghiệp vụ
# ---------------------------------------------------------------------------
def scalar(c: psycopg.Connection, sql: str, params=None):
    row = c.execute(sql, params).fetchone()
    return None if row is None else row[0]


def user_id(c, username: str) -> int:
    return scalar(c, "SELECT id FROM users WHERE username = %s", (username,))


def machine_id(c, code: str) -> int:
    return scalar(c, "SELECT id FROM machines WHERE code = %s", (code,))


_seq = int(time.time() * 1000) % 10**9


def new_reading(c, machine_code: str) -> int:
    """Chèn một bản ghi cảm biến hợp lệ, trả về reading_id."""
    global _seq
    _seq += 1
    return scalar(c, """
        INSERT INTO sensor_readings (machine_id, seq, trace_id, air_temp_k, process_temp_k,
                                     rotational_speed_rpm, torque_nm, tool_wear_min, raw, quality_status)
        VALUES ((SELECT id FROM machines WHERE code = %s), %s, gen_random_uuid(),
                298.8, 308.9, 1455, 41.3, 208, '{"src":"qa"}', 'VALID')
        RETURNING id""", (machine_code, _seq))


def open_alert(c, machine_code: str, kind: str = "FAILURE_RISK") -> tuple[int, bool]:
    rid = new_reading(c, machine_code)
    row = c.execute("SELECT alert_id, is_new FROM fn_alert_open(%s, %s, 'ML', 'TWF', %s, gen_random_uuid())",
                    (machine_id(c, machine_code), kind, rid)).fetchone()
    return row[0], row[1]


def close_all_open_alerts(c, machine_code: str) -> None:
    """Đưa mọi cảnh báo đang mở của máy về FALSE_ALARM để test bắt đầu từ trạng thái sạch."""
    lead = user_id(c, "truongca.a")
    rows = c.execute("""SELECT id, status, version FROM alerts
                        WHERE machine_id = %s AND status NOT IN ('RESOLVED','FALSE_ALARM')""",
                     (machine_id(c, machine_code),)).fetchall()
    path = {"OPEN": ["ACKNOWLEDGED", "FALSE_ALARM"], "ESCALATED": ["FALSE_ALARM"],
            "ACKNOWLEDGED": ["FALSE_ALARM"], "IN_PROGRESS": ["FALSE_ALARM"]}
    for aid, status, ver in rows:
        for to in path[status]:
            outcome = "NO_ABNORMALITY" if to == "FALSE_ALARM" else None
            ver = c.execute("SELECT version FROM fn_alert_transition(%s,%s,%s,%s,gen_random_uuid(),'qa',%s)",
                            (aid, ver, to, lead, outcome)).fetchone()[0]


@contextmanager
def as_role(c, role: str):
    c.execute(f"SET ROLE {role}")
    try:
        yield c
    finally:
        c.execute("RESET ROLE")


def sqlstate_of(exc_info) -> str | None:
    return getattr(exc_info.value, "sqlstate", None)
