"""Phiên bản KB theo nội dung (V012, G12) và truy vấn xuất dữ liệu vận hành (G36) trên schema thật.

- Khối KB trong seed được SINH từ kb/ (kb/tools/kb_build.py), không sửa tay.
- Mã băm Python tính từ sổ tay trùng từng byte với mã băm DB tính lại từ các đoạn đã nạp: hai bản cài của cùng một
  định nghĩa (Document.canonical và fn_kb_document_canonical) không được lệch nhau.
- Truy vấn của ml/src/extract.py chạy được dưới vai trò chỉ đọc maintai_analyst.
"""
from __future__ import annotations

import importlib.util
import sys
from datetime import date
from pathlib import Path

import pytest

from dbkit import as_role, new_reading

REPO = Path(__file__).resolve().parents[2]


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


kb_build = _load("kb_build", REPO / "kb" / "tools" / "kb_build.py")
VERSIONS = kb_build.load_versions()
# Chỉ tài liệu thuộc phiên bản KB đang khai báo: sổ tay mẫu cũ còn trong kb/manuals để truy vết phiên bản đã lưu
# trữ trên DB cũ, nhưng seed không nạp chúng vào DB mới.
DOCS = {d.ref: d for v in VERSIONS for d in v["docs"]}


@pytest.mark.parametrize("v", VERSIONS, ids=[v["name"] for v in VERSIONS])
def test_seed_block_is_generated_from_kb_folder(v):
    text = (REPO / v["seed"]).read_text(encoding="utf-8")
    assert kb_build.seed_block_in(text, v["name"]) == kb_build.seed_sql(v), \
        "khối KB trong seed đã cũ hoặc bị sửa tay: chạy python kb/tools/kb_build.py --write-seeds"


@pytest.mark.parametrize("ref", sorted(DOCS))
def test_db_hash_equals_manual_hash(conn, ref):
    doc = DOCS[ref]
    row = conn.execute("""SELECT content_sha256, fn_kb_document_sha256(id), fn_kb_document_canonical(id)
                          FROM kb_documents WHERE doc_code = %s AND doc_version = %s""", (doc.code, doc.version)).fetchone()
    assert row, f"{ref} chưa nạp"
    stored, recomputed, canonical = row
    assert canonical == doc.canonical(), "định nghĩa mã băm ở Python và V012 đã lệch nhau"
    assert stored == recomputed == doc.sha256()


@pytest.mark.parametrize("v", VERSIONS, ids=[v["name"] for v in VERSIONS])
def test_kb_version_name_is_content_hash(conn, v):
    kb = v["kb_version"]
    assert conn.execute("SELECT fn_kb_version_sha256(%s)", (kb,)).fetchone()[0] == v["sha256"]
    assert conn.execute("SELECT fn_kb_version_problems(%s)", (kb,)).fetchone()[0] == []
    docs = conn.execute("""SELECT array_agg(d.doc_code || '@' || d.doc_version ORDER BY d.doc_code)
                           FROM kb_version_documents x JOIN kb_documents d ON d.id = x.document_id
                           WHERE x.kb_version = %s""", (kb,)).fetchone()[0]
    assert docs == sorted(v["documents"])


def test_seeded_kb_is_active(conn):
    """Phiên bản KB kích hoạt 'always' trong kb.json là KB đang dùng sau seed; chạy lại seed không đổi (test_migrations)."""
    active = conn.execute("SELECT version FROM kb_versions WHERE status = 'active'").fetchall()
    expected = [v["kb_version"] for v in VERSIONS if v["activate"] == "always"]
    assert active == [(expected[-1],)]


def test_each_role_can_check_kb(conn):
    kb = conn.execute("SELECT version FROM kb_versions WHERE status = 'active'").fetchone()[0]
    for role in ("maintai_worker", "maintai_api", "maintai_analyst"):
        with as_role(conn, role):
            assert conn.execute("SELECT fn_kb_version_problems(%s)", (kb,)).fetchone()[0] == []


def test_extract_query_runs_as_analyst(conn):
    sys.path.insert(0, str(REPO / "ml"))
    try:
        from src import extract
    finally:
        sys.path.pop(0)
    reading = new_reading(conn, "CNCA0001")
    query = extract.QUERY.format(start=extract._literal(date(2000, 1, 1)), end=extract._literal(date(2100, 1, 1)))
    with as_role(conn, "maintai_analyst"):
        rows = conn.execute(query).fetchall()
    cols = [d.name for d in conn.execute(query + " LIMIT 0").description]
    assert cols[:9] == ["reading_id", "received_at_utc", "machine_code", "Type", "Air temperature [K]",
                        "Process temperature [K]", "Rotational speed [rpm]", "Torque [Nm]", "Tool wear [min]"]
    assert "label" in cols and "decision_version" in cols
    assert reading in [r[0] for r in rows]
