package com.maintai.ops;

import com.maintai.common.Rows;
import com.maintai.common.ApiException;
import com.maintai.common.TraceFilter;
import com.maintai.security.CurrentUser;
import com.maintai.security.SseAuth;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Hợp đồng API của FE (fe/README.md, fe/src/api.ts) + chi tiết, lịch sử và SSE. */
@RestController
@RequestMapping("/api")
@Profile("api")
@Validated
public class OperationsController {
    private final WorkflowService workflow;
    private final BriefService briefs;
    private final Rows rows;
    private final EventBroadcaster broadcaster;

    public OperationsController(WorkflowService workflow, BriefService briefs, Rows rows, EventBroadcaster broadcaster) {
        this.workflow = workflow;
        this.briefs = briefs;
        this.rows = rows;
        this.broadcaster = broadcaster;
    }

    // ------------------------------------------------------------ thiết bị (UC02)
    @GetMapping("/machines")
    public List<Map<String, Object>> machines(CurrentUser user) {
        Mappers map = workflow.mappers();
        return rows.list("SELECT * FROM v_machine_overview ORDER BY area_id, code").stream().map(map::machine).toList();
    }

    @GetMapping("/machines/{code}")
    public Map<String, Object> machine(@PathVariable String code, CurrentUser user) {
        Map<String, Object> row = rows.require("máy " + code, "SELECT * FROM v_machine_overview WHERE code = ?", code);
        Map<String, Object> out = workflow.mappers().machine(row);
        out.put("statusHistory", rows.list("""
                SELECT from_status AS "from", to_status AS "to", reason, created_at AS "at"
                FROM machine_status_events WHERE machine_id = ? ORDER BY created_at DESC LIMIT 20""", row.get("id")));
        return out;
    }

    @GetMapping("/machines/{code}/readings")
    public List<Map<String, Object>> readings(@PathVariable String code,
                                              @RequestParam(defaultValue = "50") @Min(1) @Max(500) int limit,
                                              CurrentUser user) {
        return rows.list("""
                SELECT r.id, r.seq, r.trace_id, r.received_at, r.measured_at, r.air_temp_k, r.process_temp_k,
                       r.rotational_speed_rpm, r.torque_nm, r.tool_wear_min, r.quality_status,
                       p.mode, p.risk_score, p.alert_level, p.model_version, p.policy_version, p.decision_version,
                       p.alert_source, p.error_code,
                       coalesce((SELECT array_agg(q.rule_code) FROM reading_quality_issues q WHERE q.reading_id = r.id), '{}') AS issues
                FROM sensor_readings r JOIN machines m ON m.id = r.machine_id
                LEFT JOIN predictions p ON p.reading_id = r.id AND p.purpose = 'SERVING'
                WHERE m.code = ? ORDER BY r.received_at DESC, r.id DESC LIMIT ?""", code, limit).stream().map(r -> {
            Map<String, Object> sensor = new LinkedHashMap<>();
            sensor.put("airTemperature", r.get("air_temp_k"));
            sensor.put("processTemperature", r.get("process_temp_k"));
            sensor.put("rotationalSpeed", r.get("rotational_speed_rpm"));
            sensor.put("torque", r.get("torque_nm"));
            sensor.put("toolWear", r.get("tool_wear_min"));
            Map<String, Object> prediction = new LinkedHashMap<>();
            prediction.put("mode", r.get("mode"));
            prediction.put("riskScore", r.get("risk_score"));
            prediction.put("alertLevel", r.get("alert_level"));
            prediction.put("modelVersion", r.get("model_version"));
            prediction.put("policyVersion", r.get("policy_version"));
            prediction.put("decisionVersion", r.get("decision_version"));
            prediction.put("alertSource", r.get("alert_source"));
            prediction.put("errorCode", r.get("error_code"));
            Map<String, Object> o = new LinkedHashMap<>();
            o.put("readingId", r.get("id"));
            o.put("seq", r.get("seq"));
            o.put("traceId", String.valueOf(r.get("trace_id")));
            o.put("receivedAt", Mappers.iso((OffsetDateTime) r.get("received_at")));
            o.put("measuredAt", Mappers.iso((OffsetDateTime) r.get("measured_at")));
            o.put("sensor", sensor);
            o.put("qualityStatus", r.get("quality_status"));
            o.put("issues", r.get("issues"));
            o.put("prediction", prediction);
            return o;
        }).toList();
    }

    // ------------------------------------------------------------ cảnh báo (UC03, UC10, UC11)
    @GetMapping("/alerts")
    public List<Map<String, Object>> alerts(@RequestParam(defaultValue = "500") @Min(1) @Max(2000) int limit, CurrentUser user) {
        return workflow.listAlerts(limit);
    }

    @GetMapping("/alerts/{code}")
    public Map<String, Object> alert(@PathVariable String code, CurrentUser user) {
        return workflow.alertDetail(code);
    }

    @GetMapping("/alerts/{code}/checklist")
    public Map<String, Object> checklist(@PathVariable String code, CurrentUser user) {
        return workflow.alertChecklist(code);
    }

    /** assigneeId null = giao theo khu; có giá trị = giao đích danh (D1). */
    public record AssignBody(@NotBlank @Size(max = 64) String area, @Size(max = 200) String title,
                             @NotEmpty @Size(max = 50) List<@NotBlank @Size(max = 32) String> checklistIds,
                             @Size(max = 2000) String additionalInstructions, Long assigneeId,
                             @Min(1) @Max(3) Integer priority, OffsetDateTime dueAt) {}

    @PostMapping("/alerts/{code}/assign")
    public Map<String, Object> assign(@PathVariable String code, @Valid @RequestBody AssignBody body, CurrentUser user,
                                      HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        return workflow.assign(code, body.area(), body.title(), body.checklistIds(), body.additionalInstructions(),
                body.assigneeId(), body.priority(), body.dueAt(), user, TraceFilter.of(req));
    }

    public record NoteBody(@Size(max = 2000) String note) {}

    @PostMapping("/alerts/{code}/escalate")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void escalate(@PathVariable String code, @Valid @RequestBody(required = false) NoteBody body, CurrentUser user,
                         HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        workflow.escalate(code, body == null ? null : body.note(), user, TraceFilter.of(req));
    }

    @GetMapping("/alerts/{code}/brief")
    public Map<String, Object> alertBrief(@PathVariable String code, CurrentUser user) {
        return briefs.forAlertId(workflow.alertRow(code).get("id"));
    }

    @PostMapping("/alerts/{code}/brief")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Object> requestBrief(@PathVariable String code, CurrentUser user, HttpServletRequest req) {
        return briefs.request(workflow.alertRow(code), user, TraceFilter.of(req));
    }

    // ------------------------------------------------------------ lệnh công việc (UC04–UC09)
    @GetMapping("/work-orders")
    public List<Map<String, Object>> workOrders(CurrentUser user) {
        return workflow.listWorkOrders(user, 500);
    }

    @GetMapping("/work-orders/{code}")
    public Map<String, Object> workOrder(@PathVariable String code, CurrentUser user) {
        return workflow.workOrder(code, user);
    }

    @GetMapping("/work-orders/{code}/maintenance-brief")
    public Map<String, Object> maintenanceBrief(@PathVariable String code, CurrentUser user) {
        return briefs.forAlertId(workflow.workOrderRow(code, user).get("alert_id"));
    }

    /** Nút "Tạo lại hướng dẫn" của KTV: cùng quyền xem với GET ở trên, và chỉ khi công việc còn mở. */
    @PostMapping("/work-orders/{code}/maintenance-brief")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Object> regenerateMaintenanceBrief(@PathVariable String code, CurrentUser user, HttpServletRequest req) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        if (wo.get("alert_code") == null) {
            throw ApiException.unprocessable("Công việc " + code + " không gắn cảnh báo nguy cơ hỏng nên không có hướng dẫn để tạo lại.");
        }
        if (!List.of("PENDING_ACCEPT", "IN_PROGRESS").contains(wo.get("status"))) {
            throw ApiException.conflict("Công việc " + code + " đã đóng.");
        }
        return briefs.regenerate(workflow.alertRow((String) wo.get("alert_code")), user, TraceFilter.of(req));
    }

    @PostMapping("/work-orders/{code}/acknowledge")
    public Map<String, Object> acknowledge(@PathVariable String code, CurrentUser user, HttpServletRequest req) {
        return workflow.acknowledge(code, user, TraceFilter.of(req));
    }

    /** outcome: FE hiện chưa gửi; mặc định "đã phát hiện và xử lý" (nhãn 1 cho tái huấn luyện, ADR-13). */
    public record CompleteBody(@NotBlank @Size(max = 4000) String result,
                               @Size(max = 50) List<@Size(max = 32) String> completedChecklist,
                               @Pattern(regexp = "DETECTED_AND_FIXED|NOT_CHECKED") String outcome) {}

    @PostMapping("/work-orders/{code}/complete")
    public Map<String, Object> complete(@PathVariable String code, @Valid @RequestBody CompleteBody body, CurrentUser user,
                                        HttpServletRequest req) {
        return workflow.complete(code, body.result(), body.completedChecklist(),
                body.outcome() == null ? "DETECTED_AND_FIXED" : body.outcome(), user, TraceFilter.of(req));
    }

    public record FalseAlertBody(@NotBlank @Size(max = 4000) String reason) {}

    @PostMapping("/work-orders/{code}/false-alert")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void falseAlert(@PathVariable String code, @Valid @RequestBody FalseAlertBody body, CurrentUser user,
                           HttpServletRequest req) {
        workflow.falseAlert(code, body.reason(), user, TraceFilter.of(req));
    }

    public record FeedbackItem(@NotBlank @Size(max = 64) String recommendationId,
                               @Pattern(regexp = "accepted|rejected") String decision, @Size(max = 2000) String note) {}

    public record FeedbackBody(@NotEmpty @Size(max = 100) List<@Valid FeedbackItem> items) {}

    @PostMapping("/work-orders/{code}/recommendation-feedback")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void feedback(@PathVariable String code, @Valid @RequestBody FeedbackBody body, CurrentUser user,
                         HttpServletRequest req) {
        Map<String, Object> wo = workflow.workOrderRow(code, user);
        briefs.feedback(wo, body.items().stream()
                .map(i -> new BriefService.Feedback(i.recommendationId(), i.decision(), i.note())).toList(), user,
                TraceFilter.of(req));
    }

    // ------------------------------------------------------------ sự kiện đẩy về thiết bị (bước 6)
    @GetMapping(value = "/events/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(@SseAuth CurrentUser user, jakarta.servlet.http.HttpServletResponse res) {
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("X-Accel-Buffering", "no");
        return broadcaster.subscribe(user.fullName());
    }
}
