package com.maintai.ops;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Ánh xạ dữ liệu DB sang hợp đồng FE (fe/src/domain.ts). DB lưu mã, FE nhận nhãn hiển thị.
 * Bảng đối chiếu: db/README.md mục 6.
 */
public final class Mappers {
    public static final Map<String, String> ALERT_STATUS_TO_FE = Map.of(
            "OPEN", "new", "ESCALATED", "escalated", "ACKNOWLEDGED", "pending",
            "IN_PROGRESS", "acknowledged", "RESOLVED", "closed", "FALSE_ALARM", "false-alarm");
    public static final Map<String, String> WORK_ORDER_STATUS_TO_FE = Map.of(
            "PENDING_ACCEPT", "Chờ tiếp nhận", "IN_PROGRESS", "Đang xử lý", "DONE", "Đã hoàn tất",
            "FALSE_ALARM", "Cảnh báo sai", "CANCELLED", "Đã huỷ");
    static final Map<String, String> KIND_LABEL = Map.of(
            "CONNECTION_LOST", "Mất kết nối", "DATA_QUALITY", "Dữ liệu cảm biến lỗi", "SYSTEM_ERROR", "Lỗi hệ thống");
    static final Map<String, String> KIND_CAUSE = Map.of(
            "CONNECTION_LOST", "Không nhận dữ liệu cảm biến trong ca làm việc",
            "DATA_QUALITY", "Bản ghi cảm biến vi phạm data contract");

    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter DHM = DateTimeFormatter.ofPattern("dd/MM HH:mm");

    private final ZoneId zone;

    public Mappers(ZoneId zone) {
        this.zone = zone;
    }

    /** '14:20' nếu trong hôm nay (giờ xưởng), ngược lại '03/11 14:20' — cùng kiểu FE đang hiển thị. */
    public String time(OffsetDateTime ts) {
        if (ts == null) {
            return "—";
        }
        ZonedDateTime local = ts.atZoneSameInstant(zone);
        return local.toLocalDate().equals(LocalDate.now(zone)) ? local.format(HM) : local.format(DHM);
    }

    public static String iso(OffsetDateTime ts) {
        return ts == null ? null : ts.toString();
    }

    /** Dấu thập phân kiểu Việt: 41,3. */
    public static String number(Number v, int digits) {
        if (v == null) {
            return "—";
        }
        if (digits == 0) {
            return String.valueOf(Math.round(v.doubleValue()));
        }
        return String.format(Locale.ROOT, "%." + digits + "f", v.doubleValue()).replace('.', ',');
    }

    public static Integer pct(Number risk) {
        return risk == null ? null : (int) Math.round(risk.doubleValue() * 100);
    }

    /** 6 trạng thái DB -> 5 trạng thái FE. Máy nguy cơ luôn hiện 'abnormal', kể cả ngoài ca. */
    public static String machineStatus(String status, boolean inShift) {
        return switch (status) {
            case "AT_RISK" -> "abnormal";
            case "DEGRADED" -> "degraded";
            default -> !inShift ? "off-hours" : ("UNKNOWN".equals(status) || "STALE".equals(status)) ? "no-data" : "active";
        };
    }

    public Map<String, Object> machine(Map<String, Object> r) {
        String level = (String) r.get("alert_level");
        String prediction = level == null || "UNRELIABLE".equals(level) ? "Chưa có dự đoán"
                : "INSPECT".equals(level) ? "Hỏng hóc" : "Bình thường";
        Map<String, Object> sensor = new LinkedHashMap<>();
        sensor.put("airTemperature", orZero(r.get("air_temp_k")));
        sensor.put("processTemperature", orZero(r.get("process_temp_k")));
        sensor.put("rotationalSpeed", orZero(r.get("rotational_speed_rpm")));
        sensor.put("torque", orZero(r.get("torque_nm")));
        sensor.put("toolWear", orZero(r.get("tool_wear_min")));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", r.get("code"));
        out.put("area", r.get("area_name"));
        // Vị trí trên mặt bằng khu (V008): dãy + vị trí trong dãy; null = chưa xếp vị trí.
        out.put("areaCode", r.get("area_code"));
        out.put("bay", r.get("layout_bay"));
        out.put("slot", r.get("layout_slot"));
        out.put("status", machineStatus((String) r.get("status"), Boolean.TRUE.equals(r.get("in_shift"))));
        out.put("riskScore", pct((Number) r.get("risk_score")));
        out.put("prediction", prediction);
        if ("INSPECT".equals(level) && r.get("top_failure_type") != null) {
            out.put("failureType", r.get("top_failure_type"));
        }
        out.put("sensor", sensor);
        String model = (String) r.get("model_version");
        out.put("modelVersion", model != null ? model : "RULE_FALLBACK".equals(r.get("prediction_mode")) ? "Rule Engine" : "—");
        out.put("receivedAt", time((OffsetDateTime) r.get("last_seen_at")));
        // Trường bổ sung (FE chưa dùng): phục vụ giám sát và truy vết.
        out.put("machineType", r.get("machine_type_code"));
        out.put("backendStatus", r.get("status"));
        out.put("alertLevel", level);
        out.put("qualityStatus", r.get("quality_status"));
        out.put("policyVersion", r.get("policy_version"));
        out.put("receivedAtIso", iso((OffsetDateTime) r.get("last_seen_at")));
        return out;
    }

    private static Object orZero(Object v) {
        return v == null ? 0 : v;
    }

    /** Số chữ số thập phân khi hiển thị một đại lượng: vòng/phút và phút là số nguyên, còn lại 1 chữ số. */
    public static int digitsFor(String unit) {
        return "vòng/phút".equals(unit) || "phút".equals(unit) ? 0 : 1;
    }

    public static List<String> causeFactors(List<Map<String, Object>> factors) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> f : factors) {
            String unit = (String) f.get("unit");
            out.add(f.get("label") + ": " + number((Number) f.get("value"), digitsFor(unit)) + (unit == null ? "" : " " + unit));
        }
        return out;
    }

    /** row: một dòng của v_alert_queue (+ note); factors: cause_factors đã parse. */
    public Map<String, Object> alert(Map<String, Object> r, List<Map<String, Object>> factors) {
        String kind = (String) r.get("kind");
        String failure;
        List<String> causes;
        String note = (String) r.get("note");
        if ("FAILURE_RISK".equals(kind)) {
            failure = r.get("failure_type_code") != null ? r.get("failure_type_code") + " · " + r.get("failure_type_name") : "Nguy cơ hỏng";
            causes = causeFactors(factors);
        } else {
            failure = KIND_LABEL.getOrDefault(kind, (String) r.get("kind_name"));
            causes = List.of(note != null ? note : KIND_CAUSE.getOrDefault(kind, (String) r.get("kind_name")));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", r.get("code"));
        out.put("machineId", r.get("machine_code"));
        out.put("area", r.get("area_name"));
        out.put("detectedAt", time((OffsetDateTime) r.get("opened_at")));
        out.put("status", ALERT_STATUS_TO_FE.get((String) r.get("status")));
        out.put("riskScore", pct((Number) r.get("peak_risk")));
        out.put("failureType", failure);
        out.put("causeFactors", causes);
        if (r.get("assigned_area_name") != null) {
            out.put("assignedArea", r.get("assigned_area_name"));
        }
        if (note != null) {
            out.put("note", note);
        }
        out.put("kind", kind);
        out.put("source", r.get("source"));
        out.put("hitCount", r.get("hit_count"));
        out.put("ackOverdue", r.get("ack_overdue"));
        out.put("workOrderId", r.get("work_order_code"));
        out.put("version", r.get("version"));
        out.put("detectedAtIso", iso((OffsetDateTime) r.get("opened_at")));
        return out;
    }

    /** 'check-&lt;thứ tự trong mẫu&gt;' khớp id mà FE gửi khi giao việc / hoàn tất. */
    public static String checklistItemId(Map<String, Object> item) {
        Object ord = item.get("template_ordinal");
        return ord != null ? "check-" + ord : "item-" + item.get("id");
    }

    public Map<String, Object> workOrder(Map<String, Object> r, List<Map<String, Object>> items,
                                         List<Map<String, Object>> requiredSkills) {
        Map<String, Object> out = workOrder(r, items);
        // Trường của phân hệ quản lý (V005/V006).
        out.put("priority", r.get("priority"));
        out.put("dueAtIso", r.get("due_at") instanceof OffsetDateTime d ? iso(d) : null);
        out.put("assigneeId", r.get("assignee_user_id"));
        out.put("acceptedAtIso", r.get("accepted_at") instanceof OffsetDateTime d ? iso(d) : null);
        out.put("areaCode", r.get("assigned_area_code"));
        out.put("machineName", r.get("machine_name"));
        out.put("machineCriticality", r.get("machine_criticality"));
        out.put("createdBy", r.get("created_by_name") != null ? r.get("created_by_name") : "Hệ thống");
        out.put("pmDueOn", r.get("pm_due_on") == null ? null : r.get("pm_due_on").toString());
        out.put("requiredSkills", requiredSkills.stream().map(s -> Map.of("code", s.get("code"), "name", s.get("name"),
                "isSafetyCert", s.get("isSafetyCert"))).toList());
        return out;
    }

    public Map<String, Object> workOrder(Map<String, Object> r, List<Map<String, Object>> items) {
        List<Map<String, Object>> checklist = new ArrayList<>();
        for (Map<String, Object> i : items) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("id", checklistItemId(i));
            c.put("label", i.get("label"));
            c.put("completed", i.get("completed_at") != null);
            checklist.add(c);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", r.get("code"));
        out.put("alertId", r.get("alert_code"));
        out.put("machineId", r.get("machine_code"));
        out.put("area", r.get("assigned_area_name"));
        out.put("title", r.get("title"));
        out.put("status", WORK_ORDER_STATUS_TO_FE.get((String) r.get("status")));
        out.put("checklist", checklist);
        if (r.get("instructions") != null) {
            out.put("additionalInstructions", r.get("instructions"));
        }
        if (r.get("result_note") != null) {
            out.put("result", r.get("result_note"));
        }
        out.put("createdAt", time((OffsetDateTime) r.get("created_at")));
        out.put("origin", r.get("origin"));
        out.put("assignee", r.get("assignee_name"));
        out.put("createdAtIso", iso((OffsetDateTime) r.get("created_at")));
        out.put("completedAtIso", iso((OffsetDateTime) r.get("completed_at")));
        return out;
    }
}
