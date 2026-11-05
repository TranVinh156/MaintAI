package com.maintai.manage;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.common.TraceFilter;
import com.maintai.ops.Mappers;
import com.maintai.ops.WorkflowService;
import com.maintai.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Quản lý lệnh công việc (giai đoạn 1 + 3): tạo thủ công, sửa, gợi ý người nhận, giao lại, huỷ, lịch sử,
 * giờ công, phụ tùng đã dùng. D1: giao theo khu hoặc đích danh; D2: chứng chỉ kiểm tra ở DB (MA423).
 */
@RestController
@RequestMapping("/api")
@Profile("api")
@Validated
public class WorkOrderController {
    private static final Set<String> OPEN = Set.of("PENDING_ACCEPT", "IN_PROGRESS");

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;
    private final WorkflowService workflow;

    public WorkOrderController(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events, WorkflowService workflow) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
        this.workflow = workflow;
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    // ================================================================ tạo thủ công
    /** areaCode null = khu của máy; assigneeId null = giao theo khu. Checklist = mẫu (nếu chọn) + mục tự thêm. */
    public record CreateIn(@NotBlank @Size(max = 32) String machineId, @NotBlank @Size(max = 200) String title,
                           @Size(max = 2000) String instructions, @Min(1) @Max(3) Integer priority, OffsetDateTime dueAt,
                           @Size(max = 8) String areaCode, Long assigneeId, @Size(max = 40) String templateCode,
                           @Size(max = 30) List<@NotBlank @Size(max = 300) String> items,
                           @Size(max = 10) List<@NotBlank @Size(max = 20) String> extraSkills) {}

    @PostMapping("/work-orders")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> create(@Valid @RequestBody CreateIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> machine = rows.require("máy " + body.machineId() + " đang hoạt động", """
                SELECT m.id, a.code AS area_code FROM machines m JOIN areas a ON a.id = m.area_id
                WHERE m.code = ? AND m.decommissioned_on IS NULL""", body.machineId());
        String area = blank(body.areaCode()) != null ? body.areaCode() : (String) machine.get("area_code");
        Integer areaId = workflow.areaIdOf(area);
        if (areaId == null) {
            throw ApiException.unprocessable("Khu '" + area + "' không tồn tại.");
        }
        workflow.requireAssignable(body.assigneeId());
        WorkflowService.Template template = blank(body.templateCode()) == null ? null : workflow.templateByCode(body.templateCode());
        List<Map<String, Object>> items = new ArrayList<>();
        if (template != null) {
            template.items().forEach(i -> items.add(Map.of("id", i.get("id"), "label", i.get("label"))));
        }
        if (body.items() != null) {
            body.items().forEach(label -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", null);
                m.put("label", label.trim());
                items.add(m);
            });
        }
        UUID trace = TraceFilter.of(req);
        String code = tx.execute(s -> {
            events.actor(user.id(), trace, body.assigneeId() == null ? "Tạo và giao cho khu" : "Tạo và giao đích danh");
            Map<String, Object> wo = jdbc.queryForMap("""
                    INSERT INTO work_orders (origin, machine_id, assigned_area_id, assignee_user_id, title, instructions,
                                             priority, due_at, created_by)
                    VALUES ('MANUAL', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, code""",
                    machine.get("id"), areaId, body.assigneeId(), body.title().trim(), blank(body.instructions()),
                    body.priority() == null ? 2 : body.priority(), body.dueAt(), user.id());
            workflow.insertItems(wo.get("id"), items);
            List<String> skills = workflow.insertRequiredSkills(wo.get("id"), template == null ? null : template.id(), body.extraSkills());
            events.checkQualified();
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("machine", body.machineId());
            details.put("area", area);
            details.put("assignee", body.assigneeId());
            details.put("template", template == null ? null : template.code());
            details.put("requiredSkills", skills);
            events.audit(user.id(), "work_order.create", "work_order", wo.get("id"), trace, details);
            events.notify(Map.of("type", "work_order.created", "workOrderId", wo.get("code"), "area", area));
            return (String) wo.get("code");
        });
        return workflow.reloadWorkOrder(code);
    }

    // ================================================================ sửa thông tin
    public record UpdateIn(@Size(min = 1, max = 200) String title, @Size(max = 2000) String instructions,
                           @Min(1) @Max(3) Integer priority, OffsetDateTime dueAt, boolean clearDueAt) {}

    @PatchMapping("/work-orders/{code}")
    public Map<String, Object> update(@PathVariable String code, @Valid @RequestBody UpdateIn body, CurrentUser user,
                                      HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        if (!OPEN.contains((String) wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " đã kết thúc, không sửa được.");
        }
        List<String> sets = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        if (body.title() != null) { sets.add("title = ?"); args.add(body.title().trim()); }
        if (body.instructions() != null) { sets.add("instructions = ?"); args.add(blank(body.instructions())); }
        if (body.priority() != null) { sets.add("priority = ?"); args.add(body.priority()); }
        if (body.clearDueAt()) {
            sets.add("due_at = NULL");
        } else if (body.dueAt() != null) {
            sets.add("due_at = ?");
            args.add(body.dueAt());
        }
        if (sets.isEmpty()) {
            throw ApiException.unprocessable("Không có trường nào để cập nhật.");
        }
        args.add(wo.get("id"));
        args.add(wo.get("version"));
        tx.executeWithoutResult(s -> {
            int n = jdbc.update("UPDATE work_orders SET " + String.join(", ", sets) + ", version = version + 1 WHERE id = ? AND version = ?",
                    args.toArray());
            if (n != 1) {
                throw ApiException.conflict("Công việc vừa được người khác cập nhật. Tải lại rồi thử lại.");
            }
            events.audit(user.id(), "work_order.update", "work_order", wo.get("id"), TraceFilter.of(req), Map.of("fields", sets));
            events.notify(Map.of("type", "work_order.updated", "workOrderId", code));
        });
        return workflow.reloadWorkOrder(code);
    }

    // ================================================================ gợi ý người nhận
    /**
     * Mọi KTV đang hoạt động, xếp: đủ chứng chỉ → đang trực → cùng khu → có kỹ năng hợp loại hỏng → ít việc đang giữ.
     * qualified = false nghĩa là DB sẽ CHẶN giao đích danh / tiếp nhận (D2).
     */
    private List<Map<String, Object>> candidates(int areaId, List<String> requiredSkills, String failureType) {
        String req = requiredSkills.stream().collect(Collectors.joining(",", "{", "}"));
        String today = StaffController.TODAY;
        return rows.list("""
                SELECT u.id AS "userId", u.full_name AS name, a.code AS "areaCode", a.name AS area,
                       u.home_area_id = ? AS "sameArea",
                       EXISTS (SELECT 1 FROM shift_members sm JOIN shifts s ON s.id = sm.shift_id
                               WHERE sm.user_id = u.id AND now() >= s.starts_at AND now() < s.ends_at) AS "onDuty",
                       EXISTS (SELECT 1 FROM user_absences x WHERE x.user_id = u.id AND %1$s BETWEEN x.starts_on AND x.ends_on) AS "absentToday",
                       ARRAY(SELECT s.name FROM unnest(?::text[]) r(code) JOIN skills s ON s.code = r.code
                             WHERE NOT EXISTS (SELECT 1 FROM user_skills us WHERE us.user_id = u.id AND us.skill_code = r.code
                                               AND (us.expires_on IS NULL OR us.expires_on >= %1$s))
                             ORDER BY s.name) AS missing,
                       EXISTS (SELECT 1 FROM user_skills us JOIN skills s ON s.code = us.skill_code
                               WHERE us.user_id = u.id AND s.failure_type_code = ?
                                 AND (us.expires_on IS NULL OR us.expires_on >= %1$s)) AS "matchesFailureType",
                       (SELECT count(*) FROM work_orders w WHERE w.assignee_user_id = u.id
                          AND w.status IN ('PENDING_ACCEPT', 'IN_PROGRESS'))::int AS "openWorkOrders"
                FROM users u LEFT JOIN areas a ON a.id = u.home_area_id
                WHERE u.role_code = 'technician' AND u.disabled_at IS NULL""".formatted(today), areaId, req, failureType)
                .stream().map(r -> {
                    Map<String, Object> m = new LinkedHashMap<>(r);
                    m.put("qualified", ((List<?>) r.get("missing")).isEmpty());
                    return m;
                })
                .sorted((x, y) -> {
                    for (String k : List.of("qualified", "onDuty", "sameArea", "matchesFailureType")) {
                        int c = Boolean.compare(Boolean.TRUE.equals(y.get(k)), Boolean.TRUE.equals(x.get(k)));
                        if (c != 0) {
                            return c;
                        }
                    }
                    int c = Integer.compare(((Number) x.get("openWorkOrders")).intValue(), ((Number) y.get("openWorkOrders")).intValue());
                    return c != 0 ? c : ((String) x.get("name")).compareTo((String) y.get("name"));
                }).toList();
    }

    @GetMapping("/work-orders/{code}/candidates")
    public Map<String, Object> workOrderCandidates(@PathVariable String code, @RequestParam(required = false) String area,
                                                   CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        List<Map<String, Object>> skills = rows.list("""
                SELECT s.code, s.name FROM work_order_required_skills r JOIN skills s ON s.code = r.skill_code
                WHERE r.work_order_id = ? ORDER BY s.name""", wo.get("id"));
        String failureType = wo.get("alert_id") == null ? null
                : jdbc.queryForObject("SELECT failure_type_code FROM alerts WHERE id = ?", String.class, wo.get("alert_id"));
        int areaId = area == null ? ((Number) wo.get("assigned_area_id")).intValue() : workflow.areaIdOf(area);
        return Map.of("requiredSkills", skills,
                "candidates", candidates(areaId, skills.stream().map(s -> (String) s.get("code")).toList(), failureType));
    }

    /** Gợi ý khi tạo việc thủ công (chưa có lệnh): theo khu + chứng chỉ của mẫu checklist đã chọn. */
    @GetMapping("/candidates")
    public Map<String, Object> candidatesFor(@RequestParam String area, @RequestParam(required = false) List<String> skills,
                                             @RequestParam(required = false) String failureType, CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        Integer areaId = workflow.areaIdOf(area);
        if (areaId == null) {
            throw ApiException.unprocessable("Khu '" + area + "' không tồn tại.");
        }
        List<String> codes = skills == null ? List.of() : skills.stream().filter(s -> !s.isBlank()).toList();
        List<Map<String, Object>> required = rows.list("SELECT code, name FROM skills WHERE code = ANY(?::text[]) ORDER BY name",
                codes.stream().collect(Collectors.joining(",", "{", "}")));
        return Map.of("requiredSkills", required, "candidates", candidates(areaId, codes, failureType));
    }

    /** Gợi ý trước khi giao việc từ cảnh báo: chứng chỉ lấy từ mẫu checklist sẽ dùng. */
    @GetMapping("/alerts/{code}/candidates")
    public Map<String, Object> alertCandidates(@PathVariable String code, @RequestParam(required = false) String area,
                                               CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> alert = workflow.alertRow(code);
        WorkflowService.Template t = workflow.templateFor(alert);
        List<Map<String, Object>> skills = rows.list("""
                SELECT s.code, s.name FROM checklist_template_skills r JOIN skills s ON s.code = r.skill_code
                WHERE r.template_id = ? ORDER BY s.name""", t.id());
        Integer areaId = area == null ? null : workflow.areaIdOf(area);
        if (areaId == null) {
            areaId = jdbc.queryForObject("SELECT area_id FROM machines WHERE id = ?", Integer.class, alert.get("machine_id"));
        }
        return Map.of("requiredSkills", skills,
                "candidates", candidates(areaId, skills.stream().map(s -> (String) s.get("code")).toList(),
                        (String) alert.get("failure_type_code")));
    }

    // ================================================================ giao lại, huỷ
    /** areaCode null = giữ khu; assigneeId null = chuyển về giao theo khu. Lệnh đang xử lý quay về chờ tiếp nhận. */
    public record ReassignIn(@Size(max = 8) String areaCode, Long assigneeId, @Size(max = 500) String note) {}

    @PostMapping("/work-orders/{code}/reassign")
    public Map<String, Object> reassign(@PathVariable String code, @Valid @RequestBody ReassignIn body, CurrentUser user,
                                        HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        if (!OPEN.contains((String) wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " đã kết thúc, không giao lại được.");
        }
        Integer areaId = blank(body.areaCode()) == null ? ((Number) wo.get("assigned_area_id")).intValue() : workflow.areaIdOf(body.areaCode());
        if (areaId == null) {
            throw ApiException.unprocessable("Khu '" + body.areaCode() + "' không tồn tại.");
        }
        workflow.requireAssignable(body.assigneeId());
        Object curAssignee = wo.get("assignee_user_id");
        Long cur = curAssignee == null ? null : ((Number) curAssignee).longValue();
        boolean sameArea = areaId == ((Number) wo.get("assigned_area_id")).intValue();
        if (sameArea && Objects.equals(cur, body.assigneeId()) && "PENDING_ACCEPT".equals(wo.get("status"))) {
            throw ApiException.unprocessable("Không có thay đổi nào.");
        }
        UUID trace = TraceFilter.of(req);
        tx.executeWithoutResult(s -> {
            events.actor(user.id(), trace, blank(body.note()) != null ? body.note().trim()
                    : body.assigneeId() == null ? "Giao lại cho khu" : "Giao lại đích danh");
            int n = jdbc.update("""
                    UPDATE work_orders SET assigned_area_id = ?, assignee_user_id = ?, status = 'PENDING_ACCEPT', accepted_at = NULL,
                                           version = version + 1
                    WHERE id = ? AND version = ?""", areaId, body.assigneeId(), wo.get("id"), wo.get("version"));
            if (n != 1) {
                throw ApiException.conflict("Công việc vừa được người khác cập nhật. Tải lại rồi thử lại.");
            }
            events.checkQualified();
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("fromAssignee", cur);
            details.put("toAssignee", body.assigneeId());
            details.put("area", areaId);
            events.audit(user.id(), "work_order.reassign", "work_order", wo.get("id"), trace, details);
            events.notify(Map.of("type", "work_order.updated", "workOrderId", code, "status", "PENDING_ACCEPT"));
        });
        return workflow.reloadWorkOrder(code);
    }

    public record CancelIn(@NotBlank @Size(max = 2000) String reason) {}

    /** Chỉ lệnh thủ công/PM. Lệnh từ cảnh báo phải kết thúc bằng hoàn tất / cảnh báo sai để cảnh báo có nhãn. */
    @PostMapping("/work-orders/{code}/cancel")
    public Map<String, Object> cancel(@PathVariable String code, @Valid @RequestBody CancelIn body, CurrentUser user,
                                      HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        if ("ALERT".equals(wo.get("origin"))) {
            throw ApiException.conflict("Công việc từ cảnh báo không huỷ được: hãy kết thúc bằng Hoàn tất hoặc Cảnh báo sai.");
        }
        if (!OPEN.contains((String) wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " đã kết thúc.");
        }
        UUID trace = TraceFilter.of(req);
        tx.executeWithoutResult(s -> {
            events.actor(user.id(), trace, body.reason().trim());
            int n = jdbc.update("""
                    UPDATE work_orders SET status = 'CANCELLED', completed_at = now(), result_note = ?, version = version + 1
                    WHERE id = ? AND version = ?""", body.reason().trim(), wo.get("id"), wo.get("version"));
            if (n != 1) {
                throw ApiException.conflict("Công việc vừa được người khác cập nhật. Tải lại rồi thử lại.");
            }
            events.audit(user.id(), "work_order.cancel", "work_order", wo.get("id"), trace, Map.of());
            events.notify(Map.of("type", "work_order.updated", "workOrderId", code, "status", "CANCELLED"));
        });
        return workflow.reloadWorkOrder(code);
    }

    // ================================================================ lịch sử, giờ công, phụ tùng
    @GetMapping("/work-orders/{code}/events")
    public List<Map<String, Object>> history(@PathVariable String code, CurrentUser user) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        return rows.list("""
                SELECT e.event_type AS type, e.from_status AS "from", e.to_status AS "to", a.name AS area,
                       u.full_name AS assignee, coalesce(act.full_name, 'Hệ thống') AS actor, e.note, e.created_at AS at,
                       e.trace_id::text AS "traceId"
                FROM work_order_events e JOIN areas a ON a.id = e.assigned_area_id
                LEFT JOIN users u ON u.id = e.assignee_user_id LEFT JOIN users act ON act.id = e.actor_user_id
                WHERE e.work_order_id = ? ORDER BY e.created_at, e.id""", wo.get("id")).stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>(r);
            m.put("fromLabel", r.get("from") == null ? null : Mappers.WORK_ORDER_STATUS_TO_FE.get((String) r.get("from")));
            m.put("toLabel", Mappers.WORK_ORDER_STATUS_TO_FE.get((String) r.get("to")));
            return m;
        }).toList();
    }

    @GetMapping("/work-orders/{code}/labor")
    public Map<String, Object> labor(@PathVariable String code, CurrentUser user) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        List<Map<String, Object>> entries = rows.list("""
                SELECT l.id, u.full_name AS "user", l.started_at AS "startedAt", l.ended_at AS "endedAt",
                       round(extract(epoch FROM l.ended_at - l.started_at) / 60)::int AS minutes, l.note
                FROM work_order_labor l JOIN users u ON u.id = l.user_id
                WHERE l.work_order_id = ? ORDER BY l.started_at""", wo.get("id"));
        int total = entries.stream().mapToInt(e -> ((Number) e.get("minutes")).intValue()).sum();
        return Map.of("entries", entries, "totalMinutes", total);
    }

    public record LaborIn(@NotNull OffsetDateTime startedAt, @NotNull OffsetDateTime endedAt, @Size(max = 500) String note,
                          Long userId) {}

    @PostMapping("/work-orders/{code}/labor")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> addLabor(@PathVariable String code, @Valid @RequestBody LaborIn body, CurrentUser user,
                                        HttpServletRequest req) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        if (Set.of("PENDING_ACCEPT", "CANCELLED").contains((String) wo.get("status"))) {
            throw ApiException.conflict("Chỉ ghi giờ công cho công việc đã tiếp nhận.");
        }
        Object assignee = wo.get("assignee_user_id");
        boolean isAssignee = assignee != null && ((Number) assignee).longValue() == user.id();
        if (!isAssignee && !user.isLead()) {
            throw ApiException.forbidden("Chỉ người thực hiện hoặc trưởng ca được ghi giờ công.");
        }
        long worker = body.userId() == null ? user.id() : body.userId();
        if (worker != user.id() && !user.isLead()) {
            throw ApiException.forbidden("Bạn chỉ ghi được giờ công của chính mình.");
        }
        if (!body.endedAt().isAfter(body.startedAt())) {
            throw ApiException.unprocessable("Giờ kết thúc phải sau giờ bắt đầu.");
        }
        tx.executeWithoutResult(s -> {
            Long id = jdbc.queryForObject("""
                    INSERT INTO work_order_labor (work_order_id, user_id, started_at, ended_at, note, created_by)
                    VALUES (?, ?, ?, ?, ?, ?) RETURNING id""", Long.class,
                    wo.get("id"), worker, body.startedAt(), body.endedAt(), blank(body.note()), user.id());
            events.audit(user.id(), "work_order.labor", "work_order", wo.get("id"), TraceFilter.of(req), Map.of("entry", id));
        });
        return labor(code, user);
    }

    /** Phụ tùng đã xuất cho lệnh (ghi qua POST /api/spare-parts/{id}/movements với reason ISSUE + workOrderId). */
    @GetMapping("/work-orders/{code}/parts")
    public List<Map<String, Object>> parts(@PathVariable String code, CurrentUser user) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        return rows.list("""
                SELECT sp.id AS "partId", sp.sku, sp.name, sp.unit, (-mv.qty_delta)::float8 AS quantity, u.full_name AS actor,
                       mv.note, mv.created_at AS "createdAt"
                FROM spare_part_movements mv JOIN spare_parts sp ON sp.id = mv.spare_part_id JOIN users u ON u.id = mv.actor_user_id
                WHERE mv.work_order_id = ? ORDER BY mv.created_at""", wo.get("id"));
    }
}
