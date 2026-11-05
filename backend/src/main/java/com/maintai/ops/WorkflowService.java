package com.maintai.ops;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.config.AppProperties;
import com.maintai.security.CurrentUser;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Vòng đời cảnh báo và lệnh công việc (UC03–UC06, UC10, UC11).
 *
 * <p>Trạng thái cảnh báo CHỈ đổi qua fn_alert_transition (vai trò maintai_api không có UPDATE trên alerts).
 * DB kiểm tra máy trạng thái, RBAC (alert_transition_roles) và khoá lạc quan (version): lỗi MA403/MA409/MA422
 * được ánh xạ sang HTTP ở GlobalExceptionHandler. Version luôn được đọc trong CÙNG transaction rồi truyền vào
 * (V004: version NULL bị từ chối). Mỗi thao tác ghi audit_log và pg_notify trong cùng transaction.
 */
@Service
@Profile({"api", "seed"})
public class WorkflowService {
    static final String ALERTS_SQL = """
            SELECT q.*, n.note
            FROM v_alert_queue q
            LEFT JOIN LATERAL (
              SELECT e.note FROM alert_events e WHERE e.alert_id = q.id AND e.note IS NOT NULL
              ORDER BY e.created_at DESC, e.id DESC LIMIT 1
            ) n ON true
            """;
    static final String WORK_ORDERS_SQL = """
            SELECT w.id, w.code, w.origin, w.status, w.title, w.instructions, w.result_note, w.created_at, w.accepted_at,
                   w.completed_at, w.version, w.alert_id, w.machine_id, w.assigned_area_id, w.assignee_user_id,
                   w.priority, w.due_at, w.pm_due_on, w.pm_plan_id,
                   a.code AS alert_code, m.code AS machine_code, m.name AS machine_name, m.criticality AS machine_criticality,
                   ar.name AS assigned_area_name, ar.code AS assigned_area_code, u.full_name AS assignee_name,
                   cu.full_name AS created_by_name
            FROM work_orders w
            JOIN machines m ON m.id = w.machine_id
            JOIN areas ar   ON ar.id = w.assigned_area_id
            LEFT JOIN alerts a ON a.id = w.alert_id
            LEFT JOIN users u  ON u.id = w.assignee_user_id
            LEFT JOIN users cu ON cu.id = w.created_by
            """;
    private static final String ITEMS_SQL = """
            SELECT i.id, i.work_order_id, i.ordinal, i.label, i.completed_at, ti.ordinal AS template_ordinal
            FROM work_order_items i LEFT JOIN checklist_template_items ti ON ti.id = i.template_item_id
            WHERE i.work_order_id = ANY(?::bigint[]) ORDER BY i.work_order_id, i.ordinal
            """;
    private static final String SKILLS_SQL = """
            SELECT r.work_order_id, s.code, s.name, s.is_safety_cert AS "isSafetyCert"
            FROM work_order_required_skills r JOIN skills s ON s.code = r.skill_code
            WHERE r.work_order_id = ANY(?::bigint[]) ORDER BY s.name
            """;

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;
    private final Mappers map;

    public WorkflowService(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events, AppProperties props) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
        this.map = new Mappers(props.zone());
    }

    public Mappers mappers() {
        return map;
    }

    // ------------------------------------------------------------------ đọc
    @SuppressWarnings("unchecked")
    Map<String, Object> toAlert(Map<String, Object> r) {
        Object cf = r.get("cause_factors");
        return map.alert(r, cf instanceof List<?> l ? (List<Map<String, Object>>) l : List.of());
    }

    public List<Map<String, Object>> listAlerts(int limit) {
        return rows.list(ALERTS_SQL + " ORDER BY q.opened_at DESC, q.id DESC LIMIT ?", limit)
                .stream().map(this::toAlert).toList();
    }

    public Map<String, Object> alertRow(String code) {
        return rows.require("cảnh báo " + code, ALERTS_SQL + " WHERE q.code = ?", code);
    }

    public Map<String, Object> alertDetail(String code) {
        Map<String, Object> row = alertRow(code);
        Map<String, Object> out = toAlert(row);
        List<Map<String, Object>> evs = new ArrayList<>();
        for (Map<String, Object> e : rows.list("""
                SELECT e.from_status, e.to_status, e.note, e.created_at, e.trace_id, u.full_name AS actor_name
                FROM alert_events e LEFT JOIN users u ON u.id = e.actor_user_id
                WHERE e.alert_id = ? ORDER BY e.created_at, e.id""", row.get("id"))) {
            Map<String, Object> ev = new LinkedHashMap<>();
            ev.put("from", e.get("from_status"));
            ev.put("to", e.get("to_status"));
            ev.put("actor", e.get("actor_name") != null ? e.get("actor_name") : "Hệ thống");
            ev.put("note", e.get("note"));
            ev.put("at", Mappers.iso((OffsetDateTime) e.get("created_at")));
            ev.put("traceId", String.valueOf(e.get("trace_id")));
            evs.add(ev);
        }
        out.put("events", evs);
        Map<String, Object> t = rows.one("""
                SELECT r.id, r.trace_id, r.received_at, r.air_temp_k, r.process_temp_k, r.rotational_speed_rpm, r.torque_nm,
                       r.tool_wear_min, r.quality_status, p.mode, p.risk_score, p.alert_level, p.model_version, p.policy_version
                FROM alerts a JOIN sensor_readings r ON r.id = a.trigger_reading_id
                LEFT JOIN predictions p ON p.reading_id = r.id AND p.purpose = 'SERVING' WHERE a.id = ?""", row.get("id"));
        if (t != null) {
            Map<String, Object> sensor = new LinkedHashMap<>();
            sensor.put("airTemperature", t.get("air_temp_k"));
            sensor.put("processTemperature", t.get("process_temp_k"));
            sensor.put("rotationalSpeed", t.get("rotational_speed_rpm"));
            sensor.put("torque", t.get("torque_nm"));
            sensor.put("toolWear", t.get("tool_wear_min"));
            Map<String, Object> trig = new LinkedHashMap<>();
            trig.put("readingId", t.get("id"));
            trig.put("traceId", String.valueOf(t.get("trace_id")));
            trig.put("receivedAt", Mappers.iso((OffsetDateTime) t.get("received_at")));
            trig.put("sensor", sensor);
            trig.put("qualityStatus", t.get("quality_status"));
            trig.put("mode", t.get("mode"));
            trig.put("riskScore", t.get("risk_score"));
            trig.put("alertLevel", t.get("alert_level"));
            trig.put("modelVersion", t.get("model_version"));
            trig.put("policyVersion", t.get("policy_version"));
            out.put("trigger", trig);
        }
        return out;
    }

    public record Template(int id, String code, String title, List<Map<String, Object>> items) {}

    /** Mẫu checklist đang dùng theo mã (lệnh thủ công / PM). */
    public Template templateByCode(String code) {
        Map<String, Object> t = rows.require("mẫu checklist " + code,
                "SELECT id, code, title FROM checklist_templates WHERE code = ? AND retired_at IS NULL", code);
        int id = ((Number) t.get("id")).intValue();
        return new Template(id, (String) t.get("code"), (String) t.get("title"),
                rows.list("SELECT id, ordinal, label FROM checklist_template_items WHERE template_id = ? ORDER BY ordinal", id));
    }

    public Template templateFor(Map<String, Object> alert) {
        String ft = "FAILURE_RISK".equals(alert.get("kind")) ? (String) alert.get("failure_type_code") : null;
        Map<String, Object> t = rows.one("""
                SELECT id, code, title FROM checklist_templates
                WHERE retired_at IS NULL AND (failure_type_code = ? OR code = 'CHK-GENERAL')
                ORDER BY (failure_type_code IS NOT DISTINCT FROM ?) DESC, id LIMIT 1""", ft, ft);
        if (t == null) {
            throw new IllegalStateException("Chưa có mẫu checklist nào (chạy db/seed).");
        }
        int id = ((Number) t.get("id")).intValue();
        return new Template(id, (String) t.get("code"), (String) t.get("title"),
                rows.list("SELECT id, ordinal, label FROM checklist_template_items WHERE template_id = ? ORDER BY ordinal", id));
    }

    public Map<String, Object> alertChecklist(String code) {
        Template t = templateFor(alertRow(code));
        List<Map<String, Object>> items = t.items().stream()
                .map(i -> Map.<String, Object>of("id", "check-" + i.get("ordinal"), "label", i.get("label"))).toList();
        return Map.of("templateCode", t.code(), "title", t.title(), "items", items);
    }

    /** KTV thấy việc giao cho khu mình VÀ việc giao đích danh cho mình (kể cả ở khu khác). */
    public List<Map<String, Object>> listWorkOrders(CurrentUser user, int limit) {
        List<Map<String, Object>> rs = user.isTechnician()
                ? rows.list(WORK_ORDERS_SQL + " WHERE w.assigned_area_id = ? OR w.assignee_user_id = ? ORDER BY w.created_at DESC, w.id DESC LIMIT ?",
                        user.homeAreaId(), user.id(), limit)
                : rows.list(WORK_ORDERS_SQL + " ORDER BY w.created_at DESC, w.id DESC LIMIT ?", limit);
        return withItems(rs);
    }

    private static long idOf(Map<String, Object> row, String col) {
        return ((Number) row.get(col)).longValue();
    }

    public List<Map<String, Object>> withItems(List<Map<String, Object>> wos) {
        if (wos.isEmpty()) {
            return List.of();
        }
        String ids = wos.stream().map(w -> String.valueOf(idOf(w, "id"))).collect(Collectors.joining(",", "{", "}"));
        Map<Long, List<Map<String, Object>>> byWo = rows.list(ITEMS_SQL, ids).stream()
                .collect(Collectors.groupingBy(i -> idOf(i, "work_order_id"), LinkedHashMap::new, Collectors.toList()));
        Map<Long, List<Map<String, Object>>> skillsByWo = rows.list(SKILLS_SQL, ids).stream()
                .collect(Collectors.groupingBy(i -> idOf(i, "work_order_id"), LinkedHashMap::new, Collectors.toList()));
        return wos.stream().map(w -> map.workOrder(w, byWo.getOrDefault(idOf(w, "id"), List.of()),
                skillsByWo.getOrDefault(idOf(w, "id"), List.of()))).toList();
    }

    public Map<String, Object> workOrderRow(String code, CurrentUser user) {
        Map<String, Object> row = rows.require("công việc " + code, WORK_ORDERS_SQL + " WHERE w.code = ?", code);
        if (user.isTechnician()) {
            boolean sameArea = java.util.Objects.equals(((Number) row.get("assigned_area_id")).intValue(), user.homeAreaId());
            Object assignee = row.get("assignee_user_id");
            boolean mine = assignee != null && ((Number) assignee).longValue() == user.id();
            if (!sameArea && !mine) {
                throw ApiException.forbidden("Công việc không thuộc khu bạn phụ trách.");
            }
        }
        return row;
    }

    public Map<String, Object> workOrder(String code, CurrentUser user) {
        return withItems(List.of(workOrderRow(code, user))).get(0);
    }

    public Map<String, Object> reloadWorkOrder(String code) {
        return withItems(List.of(rows.one(WORK_ORDERS_SQL + " WHERE w.code = ?", code))).get(0);
    }

    // ------------------------------------------------------------------ dùng chung cho tạo lệnh (cảnh báo / thủ công / PM)
    public Integer areaIdOf(String area) {
        return jdbc.query("SELECT id FROM areas WHERE name = ? OR code = ?", rs -> rs.next() ? rs.getInt(1) : null, area, area);
    }

    /** Người được giao đích danh phải là KTV đang hoạt động. Chứng chỉ do trigger DB kiểm tra (D2). */
    public void requireAssignable(Long assigneeId) {
        if (assigneeId == null) {
            return;
        }
        Map<String, Object> u = rows.one("SELECT role_code, disabled_at FROM users WHERE id = ?", assigneeId);
        if (u == null || u.get("disabled_at") != null) {
            throw ApiException.unprocessable("Người được giao không tồn tại hoặc đã bị khoá.");
        }
        if (!"technician".equals(u.get("role_code"))) {
            throw ApiException.unprocessable("Chỉ giao đích danh được cho kỹ thuật viên.");
        }
    }

    /** Chụp checklist vào lệnh. item: {id?: template item id, label}. */
    public void insertItems(Object woId, List<Map<String, Object>> items) {
        int n = 1;
        for (Map<String, Object> item : items) {
            jdbc.update("INSERT INTO work_order_items (work_order_id, ordinal, template_item_id, label) VALUES (?,?,?,?)",
                    woId, n++, item.get("id"), item.get("label"));
        }
    }

    /** Chứng chỉ bắt buộc = của mẫu checklist ∪ chọn thêm. Trả về danh sách mã đã ghi. */
    public List<String> insertRequiredSkills(Object woId, Integer templateId, java.util.Collection<String> extra) {
        Set<String> codes = new java.util.TreeSet<>();
        if (templateId != null) {
            codes.addAll(jdbc.queryForList("SELECT skill_code FROM checklist_template_skills WHERE template_id = ?", String.class, templateId));
        }
        if (extra != null) {
            codes.addAll(extra);
        }
        for (String c : codes) {
            int n = jdbc.update("INSERT INTO work_order_required_skills (work_order_id, skill_code) SELECT ?, code FROM skills WHERE code = ?", woId, c);
            if (n != 1) {
                throw ApiException.unprocessable("Chứng chỉ '" + c + "' không tồn tại.");
            }
        }
        return List.copyOf(codes);
    }

    // ------------------------------------------------------------------ ghi: trưởng ca
    private void transition(long alertId, String toStatus, CurrentUser user, UUID trace, String note, String outcome) {
        // Đọc version trong cùng transaction; fn_alert_transition khoá dòng và từ chối nếu version đã đổi.
        Integer version = jdbc.queryForObject("SELECT version FROM alerts WHERE id = ?", Integer.class, alertId);
        jdbc.query("SELECT (fn_alert_transition(?::bigint, ?::int, ?::text, ?::bigint, ?::uuid, ?::text, ?::text)).id",
                rs -> null, alertId, version, toStatus, user == null ? null : user.id(), trace, note, outcome);
    }

    public Map<String, Object> assign(String code, String area, String title, List<String> checklistIds,
                                      String instructions, CurrentUser user, UUID trace) {
        return assign(code, area, title, checklistIds, instructions, null, null, null, user, trace);
    }

    /**
     * Giao việc từ cảnh báo (D1): theo khu (assigneeId null) hoặc đích danh. Chứng chỉ bắt buộc chụp từ mẫu checklist;
     * người được chỉ định thiếu/hết hạn chứng chỉ => MA423 (D2).
     */
    public Map<String, Object> assign(String code, String area, String title, List<String> checklistIds,
                                      String instructions, Long assigneeId, Integer priority, OffsetDateTime dueAt,
                                      CurrentUser user, UUID trace) {
        if (checklistIds == null || checklistIds.isEmpty()) {
            throw ApiException.unprocessable("Chọn ít nhất một mục trong checklist trước khi giao việc.");
        }
        Map<String, Object> alert = alertRow(code);
        if (!Set.of("OPEN", "ESCALATED").contains((String) alert.get("status"))) {
            throw ApiException.conflict("Cảnh báo " + code + " đã được giao hoặc đã xử lý.");
        }
        Template t = templateFor(alert);
        Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
        t.items().forEach(i -> byId.put("check-" + i.get("ordinal"), i));
        List<String> unknown = checklistIds.stream().filter(c -> !byId.containsKey(c)).toList();
        if (!unknown.isEmpty()) {
            throw ApiException.unprocessable("Mục checklist không thuộc mẫu " + t.code() + ": " + String.join(", ", unknown));
        }
        List<Map<String, Object>> chosen = new HashSet<>(checklistIds).stream().map(byId::get)
                .sorted(Comparator.comparingInt(i -> ((Number) i.get("ordinal")).intValue())).toList();

        requireAssignable(assigneeId);

        String woCode = tx.execute(s -> {
            Integer areaId = areaIdOf(area);
            if (areaId == null) {
                throw ApiException.unprocessable("Khu '" + area + "' không tồn tại.");
            }
            long alertId = ((Number) alert.get("id")).longValue();
            transition(alertId, "ACKNOWLEDGED", user, trace, "Giao việc cho " + area, null);
            String finalTitle = title == null || title.isBlank() ? "Kiểm tra " + alert.get("machine_code") : title.trim();
            events.actor(user.id(), trace, assigneeId == null ? "Giao cho " + area : "Giao đích danh");
            Map<String, Object> wo = jdbc.queryForMap("""
                    INSERT INTO work_orders (origin, alert_id, machine_id, assigned_area_id, assignee_user_id, title, instructions,
                                             priority, due_at, created_by)
                    VALUES ('ALERT', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, code""",
                    alertId, alert.get("machine_id"), areaId, assigneeId, finalTitle,
                    instructions == null || instructions.isBlank() ? null : instructions.trim(),
                    priority == null ? 2 : priority, dueAt, user.id());
            insertItems(wo.get("id"), chosen);
            List<String> skills = insertRequiredSkills(wo.get("id"), t.id(), null);
            events.checkQualified();
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("alert", code);
            details.put("area", area);
            details.put("assignee", assigneeId);
            details.put("template", t.code());
            details.put("items", checklistIds);
            details.put("requiredSkills", skills);
            events.audit(user.id(), "work_order.create", "work_order", wo.get("id"), trace, details);
            events.notify(Map.of("type", "work_order.created", "workOrderId", wo.get("code"), "alertId", code, "area", area));
            return (String) wo.get("code");
        });
        return reloadWorkOrder(woCode);
    }

    public void escalate(String code, String note, CurrentUser user, UUID trace) {
        Map<String, Object> alert = alertRow(code);
        tx.executeWithoutResult(s -> {
            transition(((Number) alert.get("id")).longValue(), "ESCALATED", user, trace,
                    note == null || note.isBlank() ? null : note.trim(), null);
            events.notify(Map.of("type", "alert.updated", "alertId", code, "status", "escalated"));
        });
    }

    // ------------------------------------------------------------------ ghi: kỹ thuật viên
    private void accept(Map<String, Object> wo, CurrentUser user, UUID trace) {
        events.actor(user.id(), trace, "Tiếp nhận");
        // Lệnh giao đích danh: chỉ người được chỉ định tiếp nhận (điều kiện assignee trong WHERE chống đua).
        int n = jdbc.update("""
                UPDATE work_orders SET status = 'IN_PROGRESS', assignee_user_id = ?, accepted_at = now(), version = version + 1
                WHERE id = ? AND status = 'PENDING_ACCEPT' AND version = ? AND (assignee_user_id IS NULL OR assignee_user_id = ?)""",
                user.id(), wo.get("id"), wo.get("version"), user.id());
        if (n != 1) {
            throw ApiException.conflict("Công việc đã được người khác tiếp nhận hoặc cập nhật.");
        }
        events.checkQualified();   // D2: thiếu/hết hạn chứng chỉ => MA423, rollback cả lệnh
        if (wo.get("alert_id") != null) {
            // Sau khi giao lại, cảnh báo có thể đã IN_PROGRESS từ người trước: không chuyển lại.
            String alertStatus = jdbc.queryForObject("SELECT status FROM alerts WHERE id = ?", String.class, wo.get("alert_id"));
            if ("ACKNOWLEDGED".equals(alertStatus)) {
                transition(((Number) wo.get("alert_id")).longValue(), "IN_PROGRESS", user, trace, "Tiếp nhận " + wo.get("code"), null);
            }
        }
        wo.put("version", ((Number) wo.get("version")).intValue() + 1);
    }

    public Map<String, Object> acknowledge(String code, CurrentUser user, UUID trace) {
        Map<String, Object> wo = new LinkedHashMap<>(workOrderRow(code, user));
        Object assignee = wo.get("assignee_user_id");
        if ("IN_PROGRESS".equals(wo.get("status")) && assignee != null && ((Number) assignee).longValue() == user.id()) {
            return withItems(List.of(wo)).get(0); // bấm lại: idempotent
        }
        if (!"PENDING_ACCEPT".equals(wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " không ở trạng thái chờ tiếp nhận.");
        }
        if (assignee != null && ((Number) assignee).longValue() != user.id()) {
            throw ApiException.forbidden("Công việc " + code + " được giao đích danh cho " + wo.get("assignee_name") + ".");
        }
        tx.executeWithoutResult(s -> {
            accept(wo, user, trace);
            events.audit(user.id(), "work_order.accept", "work_order", wo.get("id"), trace, Map.of());
            events.notify(Map.of("type", "work_order.updated", "workOrderId", code, "status", "IN_PROGRESS"));
        });
        return reloadWorkOrder(code);
    }

    private Map<String, Object> finish(String code, CurrentUser user, UUID trace, String woStatus, String note,
                                       String alertStatus, String outcome, List<String> completedIds) {
        Map<String, Object> wo = new LinkedHashMap<>(workOrderRow(code, user));
        if ("PENDING_ACCEPT".equals(wo.get("status"))) {
            // QA-API-03: không bỏ qua bước Tiếp nhận — thời gian phản hồi/xử lý và người chịu trách nhiệm phải đúng.
            throw ApiException.conflict("Công việc " + code + " chưa được tiếp nhận. Hãy tiếp nhận trước khi kết thúc.");
        }
        if (!"IN_PROGRESS".equals(wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " đã kết thúc.");
        }
        Object assignee = wo.get("assignee_user_id");
        boolean isLead = java.util.Arrays.asList(CurrentUser.LEADS).contains(user.role());
        if (!isLead && (assignee == null || ((Number) assignee).longValue() != user.id())) {
            throw ApiException.forbidden("Chỉ người đã tiếp nhận công việc " + code + " (hoặc trưởng ca) mới được kết thúc.");
        }
        if (note == null || note.isBlank()) {
            throw ApiException.unprocessable("Cần nhập kết quả hoặc lý do.");
        }
        tx.executeWithoutResult(s -> {
            events.actor(user.id(), trace, note.trim());
            if (completedIds != null) {
                Set<String> wanted = new HashSet<>(completedIds);
                List<String> missing = rows.list("""
                        SELECT i.id, ti.ordinal AS template_ordinal, i.completed_at FROM work_order_items i
                        LEFT JOIN checklist_template_items ti ON ti.id = i.template_item_id WHERE i.work_order_id = ?""",
                        wo.get("id")).stream()
                        .filter(i -> i.get("completed_at") == null && !wanted.contains(Mappers.checklistItemId(i)))
                        .map(Mappers::checklistItemId).toList();
                if (!missing.isEmpty()) {
                    throw ApiException.unprocessable("Chưa hoàn tất các mục kiểm tra: " + String.join(", ", missing));
                }
                jdbc.update("UPDATE work_order_items SET completed_by = ?, completed_at = now() WHERE work_order_id = ? AND completed_at IS NULL",
                        user.id(), wo.get("id"));
            }
            int n = jdbc.update("""
                    UPDATE work_orders SET status = ?, result_note = ?, completed_at = now(), version = version + 1
                    WHERE id = ? AND status = 'IN_PROGRESS' AND version = ?""",
                    woStatus, note.trim(), wo.get("id"), wo.get("version"));
            if (n != 1) {
                throw ApiException.conflict("Công việc vừa được người khác cập nhật.");
            }
            if (wo.get("alert_id") != null) {
                transition(((Number) wo.get("alert_id")).longValue(), alertStatus, user, trace, note.trim(), outcome);
            }
            events.audit(user.id(), "work_order." + woStatus.toLowerCase(), "work_order", wo.get("id"), trace,
                    Map.of("outcome", outcome));
            events.notify(Map.of("type", "work_order.updated", "workOrderId", code, "status", woStatus));
        });
        return reloadWorkOrder(code);
    }

    public Map<String, Object> complete(String code, String result, List<String> completedIds, String outcome,
                                        CurrentUser user, UUID trace) {
        return finish(code, user, trace, "DONE", result, "RESOLVED", outcome, completedIds == null ? List.of() : completedIds);
    }

    public Map<String, Object> falseAlert(String code, String reason, CurrentUser user, UUID trace) {
        return finish(code, user, trace, "FALSE_ALARM", reason, "FALSE_ALARM", "NO_ABNORMALITY", null);
    }
}
