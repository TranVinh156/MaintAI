"""Dựng phiên bản KB từ sổ tay trong repo (G12, Ch. 24): mã băm nội dung thật, tên phiên bản theo nội dung.

Nguồn sự thật là kb/manuals/<mã>-<phiên bản>.md và kb/kb.json (phiên bản KB nào gồm tài liệu nào, ngưỡng bằng
chứng). Công cụ đọc sổ tay, tính mã băm từng tài liệu theo đúng định nghĩa của hàm SQL fn_kb_document_canonical
(migration V012), đặt tên phiên bản là kb-<8 hex> của danh sách tài liệu và ngưỡng, rồi sinh khối SQL đăng ký vào
seed. Không sửa tay khối đó: qa/db/test_kb_versions.py so khối trong seed với đầu ra của công cụ, và so mã băm Python
với mã băm DB tính lại từ các đoạn đã nạp.

Chỉ dùng thư viện chuẩn để chạy được ở cả môi trường ML lẫn QA.

  python kb/tools/kb_build.py                       liệt kê phiên bản KB và mã băm
  python kb/tools/kb_build.py --seed demo           in khối SQL của phiên bản "demo"
  python kb/tools/kb_build.py --write-seeds         thay khối của mọi phiên bản trong file seed tương ứng

Định dạng sổ tay:

  # MAN-CNC 1.0 | Sổ tay bảo trì máy CNC
  Tài liệu mẫu: có
  Loại máy: tất cả                     (hoặc: L, M)

  ## S4.2 | Mục 4.2 · Kiểm tra độ mòn dụng cụ
  Trang: 18
  An toàn: có                          (chỉ với đoạn an toàn)

  Nội dung đoạn, có thể nhiều đoạn văn cách nhau bằng dòng trống.

  Ý chính:
  - Một ý.
"""
import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KB_DIR = ROOT / "kb"
MANUALS = KB_DIR / "manuals"
KB_JSON = KB_DIR / "kb.json"
SEED_BEGIN = "-- BEGIN kb_build.py --seed {name}: sinh tự động từ kb/, không sửa tay (qa/db/test_kb_versions.py)"
SEED_END = "-- END kb_build.py --seed {name}"
ACTIVATE = ("if_none_active", "always")


class KbError(Exception):
    pass


@dataclass
class Chunk:
    section: str
    heading: str
    page: str | None = None
    safety: bool = False
    content: str = ""
    key_points: list[str] = field(default_factory=list)


@dataclass
class Document:
    code: str
    version: str
    title: str
    sample: bool
    machine_types: list[str]
    chunks: list[Chunk]
    path: Path

    @property
    def ref(self) -> str:
        return f"{self.code}@{self.version}"

    def canonical(self) -> str:
        """Giống hệt fn_kb_document_canonical(id) của V012: dòng nối bằng LF, bỏ dòng ý chính khi không có."""
        lines = [f"doc: {self.ref}", f"title: {self.title}", f"sample: {'true' if self.sample else 'false'}",
                 "machine_types: " + ",".join(sorted(self.machine_types))]
        for i, c in enumerate(self.chunks, start=1):
            lines += [f"## {c.section}", f"ordinal: {i}", f"heading: {c.heading}", f"page: {c.page or ''}",
                      f"safety: {'true' if c.safety else 'false'}", f"content: {c.content}"]
            lines += [f"key_point: {k}" for k in c.key_points]
        return "\n".join(lines)

    def sha256(self) -> str:
        return hashlib.sha256(self.canonical().encode("utf-8")).hexdigest()


def parse_manual(path: Path) -> Document:
    lines = path.read_text(encoding="utf-8").replace("\r\n", "\n").split("\n")
    m = re.fullmatch(r"# (MAN-[A-Z0-9-]+) ([0-9]+\.[0-9]+) \| (.+)", lines[0])
    if not m:
        raise KbError(f"{path.name}: dòng đầu phải là '# MAN-XXX 1.0 | Tiêu đề'")
    doc = Document(code=m[1], version=m[2], title=m[3].strip(), sample=False, machine_types=[], chunks=[], path=path)
    if path.name != f"{doc.code}-{doc.version}.md":
        raise KbError(f"{path.name}: tên file phải là {doc.code}-{doc.version}.md")
    chunk, part, body, n = None, "header", [], len(lines)

    def close():
        if chunk is None:
            return
        paras = "\n".join(body).strip()
        chunk.content = "\n\n".join(" ".join(p.split("\n")) for p in re.split(r"\n\s*\n", paras) if p.strip())
        if not chunk.content:
            raise KbError(f"{path.name} {chunk.section}: đoạn không có nội dung")

    for i in range(1, n):
        line = lines[i].rstrip()
        sec = re.fullmatch(r"## (S[0-9]+(?:\.[0-9]+)*) \| (.+)", line)
        if sec:
            close()
            if any(c.section == sec[1] for c in doc.chunks):
                raise KbError(f"{path.name}: mục {sec[1]} lặp lại")
            chunk, part, body = Chunk(section=sec[1], heading=sec[2].strip()), "meta", []
            doc.chunks.append(chunk)
        elif line.startswith("#"):
            raise KbError(f"{path.name}:{i + 1}: tiêu đề phải là '## S1 | Tên mục'")
        elif part == "header":
            if not line:
                continue
            kv = re.fullmatch(r"(Tài liệu mẫu|Loại máy): (.+)", line)
            if not kv:
                raise KbError(f"{path.name}:{i + 1}: trước mục đầu tiên chỉ có 'Tài liệu mẫu:' và 'Loại máy:'")
            if kv[1] == "Tài liệu mẫu":
                doc.sample = kv[2].strip() == "có"
            elif kv[2].strip() != "tất cả":
                doc.machine_types = [t.strip() for t in kv[2].split(",")]
                if not all(re.fullmatch(r"[LMH]", t) for t in doc.machine_types):
                    raise KbError(f"{path.name}: loại máy chỉ gồm L, M, H")
        elif part == "meta" and (kv := re.fullmatch(r"(Trang|An toàn): (.+)", line)):
            if kv[1] == "Trang":
                chunk.page = kv[2].strip()
            else:
                chunk.safety = kv[2].strip() == "có"
        elif line == "Ý chính:":
            part = "points"
        elif part == "points":
            if line.startswith("- "):
                chunk.key_points.append(line[2:].strip())
            elif line:
                raise KbError(f"{path.name}:{i + 1}: sau 'Ý chính:' chỉ có dòng '- ...'")
        else:
            if line or part == "body":
                part = "body"
                body.append(line)
    close()
    if not doc.chunks:
        raise KbError(f"{path.name}: không có mục nào")
    return doc


def load_manuals(manuals: Path = MANUALS) -> dict[str, Document]:
    docs = {}
    for p in sorted(manuals.glob("*.md")):
        d = parse_manual(p)
        docs[d.ref] = d
    return docs


def threshold_text(x: float) -> str:
    """Dạng chữ của double precision trong PostgreSQL 12+ (số ngắn nhất đọc lại đúng), trùng repr của Python."""
    return repr(float(x))


def version_canonical(docs: list[Document], threshold: float) -> str:
    """Giống hệt fn_kb_version_canonical(version) của V012."""
    lines = [f"threshold: {threshold_text(threshold)}"]
    lines += [f"document: {d.ref} {d.sha256()}" for d in sorted(docs, key=lambda d: d.code)]
    return "\n".join(lines)


def load_versions(kb_json: Path = KB_JSON, manuals: Path = MANUALS) -> list[dict]:
    docs = load_manuals(manuals)
    out = []
    for v in json.loads(kb_json.read_text(encoding="utf-8"))["versions"]:
        missing = [r for r in v["documents"] if r not in docs]
        if missing:
            raise KbError(f"phiên bản {v['name']} nhắc tới tài liệu không có trong kb/manuals: {missing}")
        codes = [r.split("@")[0] for r in v["documents"]]
        if len(set(codes)) != len(codes):
            raise KbError(f"phiên bản {v['name']} có hai phiên bản của cùng một tài liệu")
        if v.get("activate") not in ACTIVATE:
            raise KbError(f"phiên bản {v['name']}: activate phải là một trong {ACTIVATE}")
        if not 0 < v["evidence_threshold"] < 1:
            raise KbError(f"phiên bản {v['name']}: evidence_threshold phải trong (0, 1)")
        chosen = [docs[r] for r in v["documents"]]
        canonical = version_canonical(chosen, v["evidence_threshold"])
        sha = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        out.append({**v, "kb_version": "kb-" + sha[:8], "sha256": sha, "docs": chosen})
    return out


def _q(s: str | None) -> str:
    return "NULL" if s is None else "'" + s.replace("'", "''") + "'"


def seed_sql(v: dict, approved_by: str = "admin", activated_by: str = "ml.binh") -> str:
    """Khối seed idempotent: tài liệu và đoạn chỉ chèn khi chưa có, phiên bản KB qua building rồi mới active."""
    kb = v["kb_version"]
    out = [SEED_BEGIN.format(name=v["name"]),
           f"-- {kb}: {v['description']}",
           f"-- Tài liệu: {', '.join(d.ref for d in v['docs'])}; ngưỡng bằng chứng {threshold_text(v['evidence_threshold'])}."]
    for d in v["docs"]:
        sha, ref = d.sha256(), d.ref
        out += ["",
                f"-- {ref}: {d.path.relative_to(ROOT).as_posix()}",
                "INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256, is_sample, "
                "approved_by, approved_at)",
                f"VALUES ({_q(d.code)}, {_q(d.version)}, {_q(d.title)}, {_q(d.path.relative_to(ROOT).as_posix())}, "
                f"'{sha}', {'true' if d.sample else 'false'},",
                f"        (SELECT id FROM users WHERE username = {_q(approved_by)}), now())",
                "ON CONFLICT (doc_code, doc_version) DO NOTHING;",
                "DO $kb$ BEGIN",
                f"  IF EXISTS (SELECT 1 FROM kb_documents WHERE doc_code = {_q(d.code)} AND doc_version = {_q(d.version)}",
                f"             AND content_sha256 <> '{sha}') THEN",
                f"    RAISE EXCEPTION '{ref} đã có trong DB với nội dung khác sổ tay trong repo: "
                "sổ tay đã sửa thì phải tăng phiên bản tài liệu';",
                "  END IF;",
                "END $kb$;"]
        for t in sorted(d.machine_types):
            out += ["INSERT INTO kb_document_machine_types (document_id, machine_type_code)",
                    f"SELECT d.id, '{t}' FROM kb_documents d WHERE d.doc_code = {_q(d.code)} AND d.doc_version = {_q(d.version)}",
                    "  AND NOT EXISTS (SELECT 1 FROM kb_document_machine_types t WHERE t.document_id = d.id"
                    f" AND t.machine_type_code = '{t}');"]
        for i, c in enumerate(d.chunks, start=1):
            out += ["INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)",
                    f"SELECT d.id, {_q(c.section)}, {i}, {_q(c.heading)}, {_q(c.page)}, {'true' if c.safety else 'false'},",
                    f"       {_q(c.content)}",
                    f"FROM kb_documents d WHERE d.doc_code = {_q(d.code)} AND d.doc_version = {_q(d.version)}",
                    "  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id "
                    f"AND c.section_code = {_q(c.section)});"]
            for k, text in enumerate(c.key_points, start=1):
                out += ["INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)",
                        f"SELECT r.chunk_id, {k}, {_q(text)} FROM v_kb_chunk_refs r WHERE r.ref = {_q(ref + '#' + c.section)}",
                        "  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id "
                        f"AND p.ordinal = {k});"]
    out += ["",
            f"-- Phiên bản KB: tạo ở trạng thái building, gắn tài liệu, rồi kích hoạt. Trigger V012 kiểm tên {kb} đúng là",
            "-- mã băm nội dung và mọi tài liệu khớp mã băm trước khi cho active; từ đó nội dung bị khóa.",
            "INSERT INTO kb_versions (version, status, index_uri, evidence_threshold, eval_metrics)",
            f"VALUES ('{kb}', 'building', 'kb/kb.json#{v['name']}', {threshold_text(v['evidence_threshold'])}, "
            f"'{{\"source\": \"kb/kb.json#{v['name']}\", \"retrieval_eval\": null}}'::jsonb)",
            "ON CONFLICT (version) DO NOTHING;",
            "INSERT INTO kb_version_documents (kb_version, document_id, doc_code)",
            f"SELECT '{kb}', d.id, d.doc_code FROM kb_documents d",
            "WHERE (d.doc_code, d.doc_version) IN (" + ", ".join(f"({_q(d.code)}, {_q(d.version)})" for d in v["docs"]) + ")",
            f"  AND EXISTS (SELECT 1 FROM kb_versions k WHERE k.version = '{kb}' AND k.status = 'building')",
            f"  AND NOT EXISTS (SELECT 1 FROM kb_version_documents x WHERE x.kb_version = '{kb}' AND x.document_id = d.id);"]
    if v["activate"] == "always":
        cond = f"NOT EXISTS (SELECT 1 FROM kb_versions WHERE status = 'active' AND version = '{kb}')"
        archive = f"status = 'active' AND version <> '{kb}'"
    else:
        # Chỉ kích hoạt khi chưa có KB theo nội dung nào đang chạy: không giành lại KB mà seed khác (dev) đã chọn.
        cond = "NOT EXISTS (SELECT 1 FROM kb_versions WHERE status = 'active' AND version ~ '^kb-[0-9a-f]{8}$')"
        archive = "status = 'active' AND version !~ '^kb-[0-9a-f]{8}$'"
    out += [f"UPDATE kb_versions SET status = 'archived' WHERE {archive} AND {cond};",
            "UPDATE kb_versions SET status = 'active', activated_at = now(),",
            f"       activated_by = (SELECT id FROM users WHERE username = {_q(activated_by)})",
            f"WHERE version = '{kb}' AND status IN ('building', 'archived') "
            "AND NOT EXISTS (SELECT 1 FROM kb_versions WHERE status = 'active');",
            SEED_END.format(name=v["name"])]
    return "\n".join(out) + "\n"


def seed_block_in(text: str, name: str) -> str | None:
    m = re.search(re.escape(SEED_BEGIN.format(name=name)) + r".*?" + re.escape(SEED_END.format(name=name)) + r"\n?",
                  text.replace("\r\n", "\n"), re.S)
    return m[0] if m else None


def write_seed(path: Path, name: str, block: str) -> None:
    raw = path.read_bytes()
    eol = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8").replace("\r\n", "\n")
    old = seed_block_in(text, name)
    if old is None:
        raise KbError(f"{path} chưa có khối '{SEED_BEGIN.format(name=name)}': thêm hai dòng đánh dấu một lần bằng tay")
    path.write_bytes(text.replace(old, block).replace("\n", eol).encode("utf-8"))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Dựng phiên bản KB từ kb/manuals và kb/kb.json")
    ap.add_argument("--seed", metavar="TÊN", help="in khối SQL của phiên bản này")
    ap.add_argument("--write-seeds", action="store_true", help="thay khối của mọi phiên bản trong file seed của nó")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        versions = load_versions()
        if args.seed:
            v = next((v for v in versions if v["name"] == args.seed), None)
            if v is None:
                raise KbError(f"không có phiên bản {args.seed} trong kb/kb.json")
            print(seed_sql(v), end="")
        elif args.write_seeds:
            for v in versions:
                write_seed(ROOT / v["seed"], v["name"], seed_sql(v))
                print(f"{v['name']}: {v['kb_version']} -> {v['seed']}")
        else:
            for v in versions:
                print(f"{v['name']}: {v['kb_version']}, ngưỡng {v['evidence_threshold']}")
                for d in v["docs"]:
                    print(f"  {d.ref} {d.sha256()[:16]}… {len(d.chunks)} đoạn")
    except KbError as e:
        print(f"LỖI: {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
