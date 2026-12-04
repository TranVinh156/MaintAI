"""Sinh sơ đồ ER draw.io (nhiều trang) từ catalog PostgreSQL.

    python db/diagrams/generate_erd.py catalog.json db/diagrams/maintai-erd.drawio

catalog.json do db/diagrams/catalog.sql xuất ra (xem build_erd.sh). Bố cục từng trang
khai báo trong PAGES; bảng không thuộc trang hiện tại được vẽ dạng "bảng tham chiếu"
(viền đứt, chỉ các cột khoá cần cho cạnh nối).
"""
from __future__ import annotations

import json
import re
import sys
from html import escape
from pathlib import Path
from xml.sax.saxutils import quoteattr

# --------------------------------------------------------------------------- nhóm, màu
GROUPS = {
    "lookup":    ("Tra cứu",            "#f5f5f5", "#666666"),
    "identity":  ("Định danh",          "#e1d5e7", "#9673a6"),
    "registry":  ("Registry & KB",      "#fff2cc", "#d6b656"),
    "hotpath":   ("Hot path",           "#dae8fc", "#6c8ebf"),
    "alerts":    ("Cảnh báo",           "#f8cecc", "#b85450"),
    "copilot":   ("Copilot",            "#d5e8d4", "#82b366"),
    "cmms":      ("CMMS-lite",          "#ffe6cc", "#d79b00"),
    "ops":       ("Vận hành",           "#eeeeee", "#36393d"),
    "telemetry": ("Telemetry",          "#b1ddf0", "#10739e"),
    "staff":     ("Nhân sự & ca trực",  "#e6d0de", "#996185"),
}

GROUP_OF = {}
for g, names in {
    "lookup": ["roles", "areas", "shift_schedules", "machine_types", "failure_types", "feature_definitions",
               "data_quality_rules", "alert_kinds", "alert_statuses", "alert_status_transitions",
               "alert_transition_roles"],
    "identity": ["users", "otp_challenges", "api_keys"],
    "registry": ["model_versions", "model_stage_events", "policy_versions", "decision_versions", "kb_versions",
                 "kb_documents",
                 "kb_document_machine_types", "kb_chunks", "kb_chunk_key_points", "kb_version_documents",
                 "safety_block_rules"],
    "hotpath": ["machines", "machine_status_events", "sensor_readings", "reading_quality_issues", "predictions",
                "prediction_failure_type_scores", "prediction_explanations", "prediction_rule_hits"],
    "alerts": ["alerts", "alert_repeat_hits", "alert_events"],
    "copilot": ["brief_contents", "brief_retrievals", "brief_items", "brief_item_citations",
                "brief_safety_chunks", "briefs", "brief_feedback"],
    "cmms": ["checklist_templates", "checklist_template_items", "pm_plans", "work_orders", "work_order_items",
             "spare_parts", "spare_part_movements", "work_order_events", "work_order_required_skills",
             "checklist_template_skills", "work_order_labor"],
    "staff": ["skills", "user_skills", "shift_definitions", "shifts", "shift_members", "shift_handovers",
              "user_absences"],
    "ops": ["incidents", "audit_log", "outbox_events"],
    "telemetry": ["telemetry.ui_sessions", "telemetry.ui_events"],
}.items():
    for n in names:
        GROUP_OF[n] = g

# --------------------------------------------------------------------------- trang
# Mỗi trang: danh sách cột (trái → phải, bảng cha bên trái); mỗi cột xếp từ trên xuống.
# Bảng có trang "nhà" là trang đầu tiên liệt kê nó không có dấu "*"; "*" = bảng tham chiếu.
PAGES = [
    ("1 · Hot path & cảnh báo", [
        ["areas*", "machine_types"],
        ["machines", "machine_status_events", "data_quality_rules"],
        ["sensor_readings", "reading_quality_issues", "model_versions*", "policy_versions*", "decision_versions*"],
        ["predictions", "prediction_failure_type_scores", "prediction_explanations", "prediction_rule_hits",
         "feature_definitions"],
        ["alerts", "alert_repeat_hits", "failure_types", "alert_kinds", "alert_statuses", "users*", "roles*"],
        ["alert_events", "alert_status_transitions", "alert_transition_roles"],
    ]),
    ("2 · Registry & Knowledge Base", [
        ["users*", "machine_types*", "alert_kinds*", "failure_types*"],
        ["model_versions", "model_stage_events", "kb_documents", "kb_document_machine_types"],
        ["policy_versions", "kb_versions", "kb_chunks", "kb_chunk_key_points"],
        ["decision_versions", "kb_version_documents", "safety_block_rules"],
    ]),
    ("3 · Copilot (brief)", [
        ["alerts*", "users*", "kb_versions*"],
        ["briefs", "brief_contents", "kb_version_documents*", "kb_chunks*"],
        ["brief_feedback", "brief_items", "brief_retrievals", "brief_safety_chunks"],
        ["brief_item_citations"],
    ]),
    ("4 · CMMS-lite & vận hành", [
        ["areas*", "machines*", "users*", "failure_types*", "api_keys*"],
        ["checklist_templates", "checklist_template_items", "pm_plans", "alerts*", "briefs*"],
        ["work_orders", "work_order_items", "spare_parts", "incidents"],
        ["spare_part_movements", "work_order_events", "work_order_labor", "audit_log", "outbox_events"],
    ]),
    ("6 · Nhân sự, chứng chỉ & ca trực (V005–V007)", [
        ["areas*", "users*", "failure_types*", "checklist_templates*", "work_orders*"],
        ["skills", "shift_definitions", "user_absences"],
        ["user_skills", "checklist_template_skills", "work_order_required_skills", "shifts"],
        ["shift_members", "shift_handovers"],
    ]),
    ("5 · Định danh & telemetry", [
        ["roles", "areas", "shift_schedules"],
        ["users", "otp_challenges", "api_keys"],
        ["telemetry.ui_sessions", "alerts*", "briefs*"],
        ["telemetry.ui_events"],
    ]),
]

ROW_H, HEAD_H, KEY_W = 22, 30, 44
COL_GAP, ROW_GAP, MARGIN = 140, 40, 40
CHAR_W = 7.0

TYPE_ABBR = {
    "timestamp with time zone": "timestamptz",
    "time without time zone": "time",
    "double precision": "double",
    "boolean": "bool",
    "integer": "int",
    "character varying": "varchar",
}


def short_type(t: str) -> str:
    t = TYPE_ABBR.get(t, t)
    return re.sub(r"^character\((\d+)\)$", r"char(\1)", t)


# --------------------------------------------------------------------------- mô hình
class Table:
    def __init__(self, raw: dict):
        self.schema = raw["schema"]
        self.name = raw["name"]
        self.key = self.name if self.schema == "public" else f"{self.schema}.{self.name}"
        self.columns = raw["columns"]
        cons = raw["constraints"]
        self.pk = next((c["cols"] for c in cons if c["type"] == "p"), [])
        self.uniques = [c["cols"] for c in cons if c["type"] == "u"]
        self.fks = [c for c in cons if c["type"] == "f"]
        self.partial = raw["partial_unique_indexes"]
        self.fk_cols = {col for fk in self.fks for col in fk["cols"]}
        self.single_uk = {u[0] for u in self.uniques if len(u) == 1}

    def ref_key(self, fk) -> str:
        return fk["ref_table"] if fk["ref_schema"] == "public" else f'{fk["ref_schema"]}.{fk["ref_table"]}'


def load(path: str) -> dict[str, Table]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    tables = {t.key: t for t in (Table(r) for r in data["tables"])}
    missing = set(GROUP_OF) ^ set(tables)
    if missing:
        raise SystemExit(f"GROUP_OF lệch với catalog: {sorted(missing)}")
    return tables


def partial_label(defn: str) -> str:
    """'CREATE UNIQUE INDEX x ON t USING btree (a, b) WHERE (...)' -> '(a, b) WHERE …'"""
    m = re.search(r"USING \w+ (\(.*?\))(?: WHERE (.*))?$", defn)
    if not m:
        return defn
    cols, where = m.group(1), m.group(2)
    if not where:
        return cols
    where = re.sub(r"::text", "", where)
    where = re.sub(r"<> ALL \(ARRAY\[(.*?)\]\)", r"NOT IN (\1)", where)
    where = re.sub(r"= ANY \(ARRAY\[(.*?)\]\)", r"IN (\1)", where)
    where = where.strip()
    if where.startswith("(") and where.endswith(")"):
        where = where[1:-1]
    return f"{cols} WHERE {where}"


# --------------------------------------------------------------------------- XML
class Page:
    def __init__(self, index: int, title: str):
        self.prefix = f"p{index}"
        self.title = title
        self.cells: list[str] = []
        self.row_ids: dict[tuple[str, str], str] = {}
        self._n = 0

    def nid(self) -> str:
        self._n += 1
        return f"{self.prefix}-{self._n}"

    def vertex(self, value: str, style: str, x, y, w, h, parent="1", cid=None, alt=False) -> str:
        cid = cid or self.nid()
        alt_xml = f'<mxRectangle width="{w}" height="{h}" as="alternateBounds"/>' if alt else ""
        self.cells.append(
            f'<mxCell id="{cid}" value={quoteattr(value)} style="{style}" vertex="1" parent="{parent}">'
            f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry">{alt_xml}</mxGeometry></mxCell>')
        return cid

    def edge(self, src: str, tgt: str, style: str, value: str = "") -> None:
        self.cells.append(
            f'<mxCell id="{self.nid()}" value={quoteattr(value)} style="{style}" edge="1" parent="1" '
            f'source="{src}" target="{tgt}"><mxGeometry relative="1" as="geometry"/></mxCell>')

    def xml(self) -> str:
        body = "".join(self.cells)
        return (f'<diagram id="{self.prefix}" name={quoteattr(self.title)}>'
                f'<mxGraphModel dx="1600" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" '
                f'arrows="1" fold="1" page="0" pageScale="1" pageWidth="1654" pageHeight="1169" math="0" shadow="0">'
                f'<root><mxCell id="0"/><mxCell id="1" parent="0"/>{body}</root></mxGraphModel></diagram>')


CELL = ("shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;"
        "overflow=hidden;whiteSpace=wrap;html=1;fontSize=11;")
ROW = ("shape=tableRow;horizontal=0;startSize=0;swimlaneHead=0;swimlaneBody=0;fillColor=none;collapsible=0;"
       "dropTarget=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;top=0;left=0;right=0;bottom=0;html=1;")


def table_rows(t: Table, ghost: bool, needed: set[str]) -> list[tuple[str, str, str, str]]:
    """(cột, nhãn khoá, kiểu, kiểu chữ) cho từng dòng; cột rỗng = dòng ràng buộc."""
    rows = []
    for c in t.columns:
        name = c["name"]
        if ghost and name not in needed and name not in t.pk:
            continue
        keys = []
        if name in t.pk:
            keys.append("PK")
        if name in t.fk_cols:
            keys.append("FK")
        if name in t.single_uk:
            keys.append("UK")
        typ = short_type(c["type"])
        if c["generated"]:
            typ += " (sinh)"
        elif c["identity"]:
            typ += " (id)"
        style = ""
        if name in t.pk:
            style = "fontStyle=5;"          # đậm + gạch chân
        elif not c["notnull"]:
            style = "fontStyle=2;fontColor=#555555;"   # nghiêng = cho phép NULL
        rows.append((name, ",".join(keys), typ, style))
    if not ghost:
        for u in t.uniques:
            if len(u) > 1:
                rows.append(("", "UQ", "(" + ", ".join(u) + ")", "fontColor=#7f6000;"))
        for p in t.partial:
            rows.append(("", "UQ*", partial_label(p["def"]), "fontColor=#7f6000;fontStyle=2;"))
    return rows


def draw_table(page: Page, t: Table, x: int, y: int, ghost: bool, needed: set[str], home: str | None):
    group = GROUP_OF[t.key]
    _, fill, stroke = GROUPS[group]
    rows = table_rows(t, ghost, needed)
    name_w = max([len(r[0]) for r in rows if r[0]] + [6]) * CHAR_W + 18
    # Dòng ràng buộc (cột rỗng) dùng chung ô tên + kiểu.
    type_w = max([len(r[2]) for r in rows if r[0]] + [4]) * CHAR_W + 14
    title = t.key + (f"  ↗ {home}" if ghost and home else "")
    extra_w = max([len(r[2]) * CHAR_W + 14 for r in rows if not r[0]] + [0])
    width = int(max(KEY_W + name_w + type_w, KEY_W + extra_w, len(title) * 7.6 + 30))
    type_w = width - KEY_W - name_w
    height = HEAD_H + ROW_H * len(rows)
    if ghost:
        style = (f"shape=table;startSize={HEAD_H};container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;"
                 f"rowLines=0;fontStyle=1;align=center;resizeLast=1;html=1;dashed=1;fillColor=#ffffff;"
                 f"strokeColor={stroke};fontColor=#666666;")
    else:
        style = (f"shape=table;startSize={HEAD_H};container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;"
                 f"rowLines=0;fontStyle=1;align=center;resizeLast=1;html=1;fillColor={fill};strokeColor={stroke};"
                 f"swimlaneFillColor=#ffffff;")
    tid = page.vertex(title, style, x, y, width, height)
    for i, (col, key, typ, fstyle) in enumerate(rows):
        bottom = "1" if (i < len(rows) - 1 and rows[i + 1][0] == "" and col != "") else "0"
        rid = page.vertex("", ROW.replace("bottom=0;", f"bottom={bottom};") + f"strokeColor={stroke};",
                          0, HEAD_H + i * ROW_H, width, ROW_H, parent=tid)
        if col:
            page.row_ids[(t.key, col)] = rid
        page.vertex(escape(key), CELL + "fontStyle=1;align=center;", 0, 0, KEY_W, ROW_H, parent=rid, alt=True)
        if col:
            page.vertex(escape(col), CELL + "align=left;spacingLeft=6;" + fstyle, KEY_W, 0, name_w, ROW_H,
                        parent=rid, alt=True)
            page.vertex(escape(typ), CELL + "align=left;spacingLeft=6;fontColor=#555555;", KEY_W + name_w, 0,
                        width - KEY_W - name_w, ROW_H, parent=rid, alt=True)
        else:
            page.vertex(escape(typ), CELL + "align=left;spacingLeft=6;" + fstyle, KEY_W, 0, width - KEY_W, ROW_H,
                        parent=rid, alt=True)
    return width, height


def build_detail_page(index: int, title: str, columns: list[list[str]], tables: dict[str, Table],
                      home_page: dict[str, str]) -> Page:
    page = Page(index, title)
    on_page = {n.rstrip("*") for col in columns for n in col}
    ghosts = {n.rstrip("*") for col in columns for n in col if n.endswith("*")}
    # Cột cần hiện ở bảng tham chiếu = cột được FK từ các bảng trên trang trỏ tới.
    needed: dict[str, set[str]] = {g: set() for g in ghosts}
    for key in on_page:
        for fk in tables[key].fks:
            ref = tables[key].ref_key(fk)
            if ref in needed:
                needed[ref].update(fk["ref_cols"])
            # bảng tham chiếu trỏ đi (vd. alerts.machine_id -> machines) không vẽ.
    x = MARGIN
    for col in columns:
        y, col_w = MARGIN + 50, 0
        for n in col:
            key = n.rstrip("*")
            ghost = n.endswith("*")
            w, h = draw_table(page, tables[key], x, y, ghost, needed.get(key, set()),
                              home_page.get(key) if ghost else None)
            y += h + ROW_GAP
            col_w = max(col_w, w)
        x += col_w + COL_GAP
    page.vertex(f"<b>MaintAI — {escape(title)}</b>",
                "text;html=1;fontSize=18;align=left;verticalAlign=middle;strokeColor=none;fillColor=none;",
                MARGIN, MARGIN, 900, 36)

    seen = set()
    for key in sorted(on_page):
        t = tables[key]
        if key in ghosts:
            continue   # chỉ vẽ cạnh xuất phát từ bảng "nhà" của trang
        for fk in t.fks:
            ref = t.ref_key(fk)
            if ref not in on_page:
                continue
            src_col, ref_col = fk["cols"][0], fk["ref_cols"][0]
            sig = (key, src_col, ref, ref_col)
            composite = len(fk["cols"]) > 1
            if sig in seen and not composite:
                continue
            seen.add(sig)   # FK đơn trùng cột đầu với FK tổ hợp được gỡ ở dedupe_simple_edges
            child_one = set(fk["cols"]) == set(t.pk) or any(set(fk["cols"]) == set(u) for u in t.uniques)
            notnull = all(next(c for c in t.columns if c["name"] == col)["notnull"] for col in fk["cols"])
            style = ("edgeStyle=entityRelationEdgeStyle;html=1;rounded=0;endFill=0;startFill=0;"
                     f"startArrow={'ERmandOne' if notnull else 'ERzeroToOne'};"
                     f"endArrow={'ERzeroToOne' if child_one else 'ERzeroToMany'};"
                     "strokeColor=#666666;fontSize=10;fontColor=#666666;labelBackgroundColor=#ffffff;")
            label = ""
            if composite:
                style += "dashed=1;strokeColor=#b85450;"
                label = "(" + ", ".join(fk["cols"]) + ")"
            src = page.row_ids.get((ref, ref_col))
            tgt = page.row_ids.get((key, src_col))
            if src and tgt:
                page.edge(src, tgt, style, label)
    return page


def dedupe_simple_edges(page: Page) -> None:
    """Bỏ cạnh FK đơn khi cùng cặp dòng đã có cạnh FK tổ hợp (giữ cạnh nét đứt)."""
    pat = re.compile(r'source="([^"]+)" target="([^"]+)"')
    composite_pairs = {pat.search(c).groups() for c in page.cells if 'edge="1"' in c and "dashed=1" in c}
    page.cells = [c for c in page.cells
                  if not ('edge="1"' in c and "dashed=1" not in c and pat.search(c).groups() in composite_pairs)]


def build_overview(tables: dict[str, Table], home_page: dict[str, str]) -> Page:
    page = Page(0, "0 · Tổng quan")
    page.vertex("<b>MaintAI — Sơ đồ ER tổng quan</b><br><font style=\"font-size:12px\">PostgreSQL 16 · "
                f"{len(tables)} bảng · sinh tự động từ db/migrations (db/diagrams/generate_erd.py)</font>",
                "text;html=1;fontSize=20;align=left;verticalAlign=top;strokeColor=none;fillColor=none;",
                MARGIN, MARGIN, 900, 60)
    layout = [  # (nhóm, x, y) — hàng trên: luồng dữ liệu chính; hàng dưới: phần phụ thuộc
        ("identity", 40, 140), ("registry", 480, 140), ("hotpath", 920, 140), ("alerts", 1360, 140),
        ("ops", 1800, 140),
        ("lookup", 40, 560), ("copilot", 920, 560), ("cmms", 1360, 560), ("telemetry", 1800, 560),
    ]
    box_w, line_h = 300, 20
    group_ids = {}
    for g, x, y in layout:
        label, fill, stroke = GROUPS[g]
        names = [k for k, v in GROUP_OF.items() if v == g]
        h = 36 + line_h * len(names) + 10
        cid = page.vertex(escape(label), f"swimlane;html=1;startSize=30;fontStyle=1;fontSize=13;rounded=1;"
                          f"fillColor={fill};strokeColor={stroke};swimlaneFillColor=#ffffff;arcSize=6;",
                          x, y, box_w, h)
        group_ids[g] = cid
        for i, n in enumerate(names):
            page.vertex(f"{escape(n)}  <font color=\"#999999\">(trang {escape(home_page[n].split(' · ')[0])})</font>",
                        "text;html=1;align=left;verticalAlign=middle;spacingLeft=10;fontSize=11;"
                        "strokeColor=none;fillColor=none;", 0, 34 + i * line_h, box_w, line_h, parent=cid)
    # (từ, đến, nhãn, điểm ra/vào) — điểm cố định để mũi tên không cắt qua danh sách bảng.
    flows = [
        ("identity", "registry", "người tạo / duyệt", "exitX=1;exitY=0.5;entryX=0;entryY=0.25;"),
        ("registry", "hotpath", "model + policy", "exitX=1;exitY=0.25;entryX=0;entryY=0.3;"),
        ("hotpath", "alerts", "vượt ngưỡng → mở", "exitX=1;exitY=0.25;entryX=0;entryY=0.5;"),
        ("alerts", "ops", "audit, sự cố", "exitX=1;exitY=0.5;entryX=0;entryY=0.5;"),
        ("alerts", "cmms", "work_orders.alert_id", "exitX=0.5;exitY=1;entryX=0.5;entryY=0;"),
        ("alerts", "copilot", "job brief", "exitX=0.2;exitY=1;entryX=0.8;entryY=0;"),
        ("registry", "copilot", "KB, trích dẫn", "exitX=0.5;exitY=1;entryX=0;entryY=0.3;"),
        ("alerts", "telemetry", "ui_events.alert_id", "exitX=0.85;exitY=1;entryX=0.5;entryY=0;"),
    ]
    for a, b, label, ports in flows:
        page.edge(group_ids[a], group_ids[b],
                  "edgeStyle=orthogonalEdgeStyle;html=1;rounded=1;endArrow=block;endFill=1;strokeWidth=2;"
                  "strokeColor=#999999;fontSize=11;fontColor=#333333;labelBackgroundColor=#ffffff;" + ports,
                  label)

    legend = [
        "<b>Chú giải</b>",
        "<b>PK</b> khoá chính (đậm, gạch chân) · <b>FK</b> khoá ngoại · <b>UK</b> duy nhất một cột",
        "<b>UQ</b> ràng buộc duy nhất nhiều cột · <b>UQ*</b> unique index một phần/biểu thức",
        "<i>Tên cột nghiêng</i> = cho phép NULL · (id) identity · (sinh) cột sinh",
        "Cạnh xám: FK · <font color=\"#b85450\">cạnh đỏ nét đứt</font>: FK tổ hợp (giữ nhất quán liên bảng)",
        "Đầu cạnh: ||  bắt buộc một · o|  không hoặc một · o{  không hoặc nhiều",
        "Bảng viền đứt = bảng thuộc trang khác (↗ tên trang), chỉ hiện cột khoá",
    ]
    page.vertex("<br>".join(legend),
                "rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=12;fontSize=12;"
                "fillColor=#ffffff;strokeColor=#999999;arcSize=4;", 40, 880, 640, 170)
    return page


def main(catalog: str, out: str) -> None:
    tables = load(catalog)
    home_page: dict[str, str] = {}
    for title, cols in PAGES:
        for col in cols:
            for n in col:
                if not n.endswith("*"):
                    if n in home_page:
                        raise SystemExit(f"{n} có hai trang nhà")
                    home_page[n] = title
    absent = set(tables) - set(home_page)
    if absent:
        raise SystemExit(f"Bảng chưa có trang: {sorted(absent)}")

    pages = [build_overview(tables, home_page)]
    for i, (title, cols) in enumerate(PAGES, start=1):
        p = build_detail_page(i, title, cols, tables, home_page)
        dedupe_simple_edges(p)
        pages.append(p)

    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<mxfile host="app.diagrams.net" agent="MaintAI generate_erd.py" version="24.0.0">'
           + "".join(p.xml() for p in pages) + "</mxfile>\n")
    Path(out).write_text(xml, encoding="utf-8")
    n_edges = sum(c.count('edge="1"') for p in pages[1:] for c in p.cells)
    print(f"Đã ghi {out}: {len(pages)} trang, {len(tables)} bảng, {n_edges} cạnh FK")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
