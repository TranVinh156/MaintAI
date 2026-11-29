"""Kiểm tra hình dạng JSON theo fe/src/domain.ts (không phụ thuộc thư viện schema)."""
from __future__ import annotations

import re
from datetime import datetime

HHMM = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")

MACHINE_STATUS = {"active", "abnormal", "off-hours", "degraded", "no-data"}
ALERT_STATUS = {"new", "pending", "acknowledged", "closed", "false-alarm", "escalated"}
WO_STATUS = {"Chờ tiếp nhận", "Đang xử lý", "Đã hoàn tất", "Cảnh báo sai"}
PREDICTION = {"Bình thường", "Hỏng hóc", "Chưa có dự đoán"}
FAILURE_TYPES = {"TWF", "HDF", "PWF", "OSF"}

NUM = (int, float)


class Shape:
    def __init__(self, name: str, obj):
        self.name, self.obj, self.errors = name, obj, []

    def _get(self, key, required):
        if not isinstance(self.obj, dict):
            self.errors.append(f"{self.name} không phải object")
            return None, False
        if key not in self.obj:
            if required:
                self.errors.append(f"{self.name}.{key} thiếu")
            return None, False
        return self.obj[key], True

    def field(self, key, types, required=True, nullable=False, enum=None):
        v, present = self._get(key, required)
        if not present:
            return v
        if v is None:
            if not nullable and required:
                self.errors.append(f"{self.name}.{key} là null")
            return v
        if not isinstance(v, types) or isinstance(v, bool) and bool not in (types if isinstance(types, tuple) else (types,)):
            self.errors.append(f"{self.name}.{key} sai kiểu: {type(v).__name__}")
        elif enum is not None and v not in enum:
            self.errors.append(f"{self.name}.{key}={v!r} ngoài {sorted(enum)}")
        return v

    def clock(self, key, required=True):
        """Giờ hiển thị 'HH:mm' (fe/src/App.tsx dùng dạng này) + bản ISO đầy đủ ở '<key>Iso' nếu có."""
        v = self.field(key, str, required)
        if isinstance(v, str) and not HHMM.match(v):
            self.errors.append(f"{self.name}.{key}={v!r} không theo dạng HH:mm")
        if isinstance(self.obj, dict) and self.obj.get(f"{key}Iso") is not None:
            self.iso_time(f"{key}Iso")
        return v

    def percent(self, key):
        """riskScore là phần trăm 0-100 (FE hiển thị riskScore kèm dấu %)."""
        v = self.field(key, NUM, nullable=True)
        if isinstance(v, NUM) and not 0 <= v <= 100:
            self.errors.append(f"{self.name}.{key}={v} ngoài [0,100]")
        return v

    def iso_time(self, key, required=True):
        v = self.field(key, str, required)
        if isinstance(v, str):
            try:
                dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    self.errors.append(f"{self.name}.{key} thiếu múi giờ: {v}")
            except ValueError:
                self.errors.append(f"{self.name}.{key} không phải ISO-8601: {v}")
        return v


def check_machine(m) -> list[str]:
    s = Shape(f"Machine[{m.get('id') if isinstance(m, dict) else '?'}]", m)
    s.field("id", str)
    s.field("area", str)
    s.field("status", str, enum=MACHINE_STATUS)
    risk = s.percent("riskScore")
    pred = s.field("prediction", str, enum=PREDICTION)
    s.field("failureType", str, required=False, nullable=True, enum=FAILURE_TYPES)
    sensor = s.field("sensor", dict)
    if isinstance(sensor, dict):
        ss = Shape(f"{s.name}.sensor", sensor)
        for k in ("airTemperature", "processTemperature", "rotationalSpeed", "torque", "toolWear"):
            ss.field(k, NUM, nullable=True)
        s.errors += ss.errors
    s.field("modelVersion", str, nullable=True)
    s.clock("receivedAt", required=False)
    if pred == "Chưa có dự đoán" and isinstance(risk, NUM):
        s.errors.append(f"{s.name}: 'Chưa có dự đoán' nhưng có riskScore")
    return s.errors


def check_alert(a) -> list[str]:
    s = Shape(f"Alert[{a.get('id') if isinstance(a, dict) else '?'}]", a)
    aid = s.field("id", str)
    if isinstance(aid, str) and not aid.startswith("CB-"):
        s.errors.append(f"{s.name}.id không theo mẫu CB-xxxx")
    s.field("machineId", str)
    s.field("area", str)
    s.clock("detectedAt")
    s.field("status", str, enum=ALERT_STATUS)
    s.percent("riskScore")
    s.field("failureType", str, required=False, nullable=True)
    cf = s.field("causeFactors", list)
    if isinstance(cf, list) and not all(isinstance(x, str) for x in cf):
        s.errors.append(f"{s.name}.causeFactors phải là string[]")
    s.field("assignedArea", str, required=False, nullable=True)
    s.field("note", str, required=False, nullable=True)
    return s.errors


def check_work_order(w) -> list[str]:
    s = Shape(f"WorkOrder[{w.get('id') if isinstance(w, dict) else '?'}]", w)
    wid = s.field("id", str)
    if isinstance(wid, str) and not wid.startswith("CV-"):
        s.errors.append(f"{s.name}.id không theo mẫu CV-xxxx")
    s.field("alertId", str, nullable=True)   # null với việc thủ công / PM (domain.ts: string | null)
    s.field("machineId", str)
    s.field("area", str)
    s.field("title", str)
    s.field("status", str, enum=WO_STATUS)
    cl = s.field("checklist", list)
    if isinstance(cl, list):
        for i, item in enumerate(cl):
            cs = Shape(f"{s.name}.checklist[{i}]", item)
            cs.field("id", str)
            cs.field("label", str)
            cs.field("completed", bool)
            s.errors += cs.errors
    s.field("additionalInstructions", str, required=False, nullable=True)
    s.field("result", str, required=False, nullable=True)
    s.clock("createdAt")
    return s.errors


BRIEF_ORIGINS = {"LLM", "HANDBOOK", "TEMPLATE", "SYSTEM"}
BRIEF_STATUS = {"NONE", "PENDING", "GENERATING", "READY", "INSUFFICIENT_EVIDENCE", "FALLBACK", "ERROR"}
EQUIPMENT_SOURCE = {"ML", "RULE"}


def check_equipment(e) -> list[str]:
    """Khối "Tình trạng thiết bị" (yêu cầu 2.3): hệ thống dựng từ bản ghi mở cảnh báo, không qua LLM."""
    s = Shape("MaintenanceBrief.equipmentStatus", e)
    for k in ("alertId", "machineId", "readingAt"):
        s.field(k, str)
    source = s.field("source", str, enum=EQUIPMENT_SOURCE)
    risk = s.field("riskScore", int, nullable=True)
    if source == "RULE" and risk is not None:
        s.errors.append("cảnh báo chấm bằng luật không có riskScore (chỉ mô hình ML mới cho điểm nguy cơ)")
    for i, r in enumerate(s.field("readings", list) or []):
        rs = Shape(f"equipmentStatus.readings[{i}]", r)
        rs.field("label", str)
        rs.field("value", str)
        rs.field("riskFactor", bool)
        s.errors += rs.errors
    for k in ("riskFactors", "ruleHits"):
        v = s.field(k, list)
        if isinstance(v, list) and not all(isinstance(x, str) for x in v):
            s.errors.append(f"equipmentStatus.{k} phải là string[]")
    return s.errors


def check_brief(b) -> list[str]:
    s = Shape("MaintenanceBrief", b)
    recs = s.field("recommendations", list) or []
    refs = s.field("references", list) or []
    # Yêu cầu 2.3: không đủ bằng chứng thì phải thông báo (fallbackReason) VÀ chuyển sang checklist chuẩn.
    status = s.field("status", str, enum=BRIEF_STATUS)
    reason = s.field("fallbackReason", str, required=False, nullable=True)
    if status == "INSUFFICIENT_EVIDENCE" and not (isinstance(reason, str) and reason.strip()):
        s.errors.append("brief INSUFFICIENT_EVIDENCE phải có fallbackReason (thông báo vì sao thiếu bằng chứng)")
    if status in ("INSUFFICIENT_EVIDENCE", "FALLBACK") and isinstance(b, dict) and b.get("kind") != "STATIC_FALLBACK":
        s.errors.append(f"brief {status} phải mang checklist chuẩn (kind=STATIC_FALLBACK), nhận {b.get('kind')!r}")
    s.field("canRegenerate", bool, required=False)
    regen = s.field("regeneration", dict, required=False, nullable=True)
    if isinstance(regen, dict):
        rs = Shape("MaintenanceBrief.regeneration", regen)
        rs.field("status", str, enum={"PENDING", "GENERATING", "ERROR"})
        s.errors += rs.errors
        if regen.get("status") in ("PENDING", "GENERATING") and isinstance(b, dict) and b.get("canRegenerate"):
            s.errors.append("đang soạn lại mà canRegenerate=true (cho phép gửi chồng yêu cầu)")
    equipment = s.field("equipmentStatus", dict, required=False, nullable=True)
    if isinstance(equipment, dict):
        s.errors += check_equipment(equipment)
    ref_ids = set()
    for i, r in enumerate(refs):
        rs = Shape(f"references[{i}]", r)
        ref_ids.add(rs.field("id", str))
        for k in ("documentTitle", "section", "page", "excerpt", "sourceLabel", "version", "recommendationTitle"):
            rs.field(k, str)
        kp = rs.field("keyPoints", list)
        if isinstance(kp, list) and not all(isinstance(x, str) for x in kp):
            rs.errors.append("keyPoints phải là string[]")
        rs.field("isSample", bool, required=False)
        s.errors += rs.errors
    for i, r in enumerate(recs):
        rs = Shape(f"recommendations[{i}]", r)
        for k in ("id", "title", "body", "referenceId"):
            rs.field(k, str)
        # referenceId rỗng hợp lệ (FE kiểm reference&&) khi: mục "điều chưa chắc chắn", hoặc brief dự phòng
        # STATIC_FALLBACK (checklist chuẩn, không có nội dung LLM nên không có trích dẫn). Mục SAFETY luôn phải có nguồn.
        no_citation_ok = isinstance(r, dict) and r.get("referenceId") == "" and r.get("kind") != "SAFETY" and (
            r.get("kind") == "UNCERTAINTY" or (isinstance(b, dict) and b.get("kind") == "STATIC_FALLBACK"))
        if no_citation_ok:
            pass
        elif isinstance(r, dict) and r.get("referenceId") not in ref_ids:
            rs.errors.append(f"referenceId={r.get('referenceId')!r} không có trong references (trích dẫn treo)")
        # origin: FE dựa vào đây để đánh dấu đoạn do AI (LLM) soạn. Khối an toàn luôn là nguyên văn sổ tay;
        # brief dự phòng không có nội dung LLM.
        origin = rs.field("origin", str, enum=BRIEF_ORIGINS)
        if isinstance(r, dict) and origin in BRIEF_ORIGINS:
            if (r.get("kind") == "SAFETY") != (origin == "HANDBOOK"):
                rs.errors.append(f"kind={r.get('kind')!r} mà origin={origin!r}: chỉ khối an toàn là nguyên văn sổ tay")
            elif origin == "LLM" and isinstance(b, dict) and b.get("kind") == "STATIC_FALLBACK":
                rs.errors.append("brief STATIC_FALLBACK không được có mục do LLM sinh")
        s.errors += rs.errors
    return s.errors
