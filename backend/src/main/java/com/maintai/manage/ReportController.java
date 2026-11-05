package com.maintai.manage;

import com.maintai.common.ApiException;
import com.maintai.common.Rows;
import com.maintai.security.CurrentUser;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Báo cáo vận hành theo ca (giai đoạn 3) và chạy job PM theo yêu cầu.
 * MTTA = trung bình (tiếp nhận − tạo) của lệnh được tiếp nhận trong ca; MTTR = trung bình (kết thúc − tiếp nhận)
 * của lệnh kết thúc trong ca (hoàn tất hoặc cảnh báo sai). Mọi số liệu tính từ dữ liệu gốc, không lưu.
 */
@RestController
@RequestMapping("/api")
@Profile("api")
public class ReportController {
    private static final String PER_SHIFT = """
            SELECT s.id AS "shiftId", s.work_date AS date, a.code AS "areaCode", a.name AS area, d.code AS "shiftCode",
                   d.name AS "shiftName", s.starts_at AS "startsAt", s.ends_at AS "endsAt",
                   (SELECT u.full_name FROM shift_members sm JOIN users u ON u.id = sm.user_id
                     WHERE sm.shift_id = s.id AND sm.role_in_shift = 'LEAD') AS lead,
                   (SELECT count(*) FROM shift_members sm WHERE sm.shift_id = s.id AND sm.role_in_shift = 'TECH')::int AS technicians,
                   (SELECT count(*) FROM alerts x JOIN machines m ON m.id = x.machine_id
                     WHERE m.area_id = s.area_id AND x.opened_at >= s.starts_at AND x.opened_at < s.ends_at)::int AS "alertsOpened",
                   (SELECT count(*) FROM work_orders w
                     WHERE w.assigned_area_id = s.area_id AND w.created_at >= s.starts_at AND w.created_at < s.ends_at)::int AS "workOrdersCreated",
                   (SELECT count(*) FROM work_orders w WHERE w.assigned_area_id = s.area_id AND w.status IN ('DONE', 'FALSE_ALARM')
                       AND w.completed_at >= s.starts_at AND w.completed_at < s.ends_at)::int AS "workOrdersClosed",
                   (SELECT round(avg(extract(epoch FROM w.accepted_at - w.created_at)) / 60)::int FROM work_orders w
                     WHERE w.assigned_area_id = s.area_id AND w.accepted_at >= s.starts_at AND w.accepted_at < s.ends_at) AS "mttaMinutes",
                   (SELECT round(avg(extract(epoch FROM w.completed_at - w.accepted_at)) / 60)::int FROM work_orders w
                     WHERE w.assigned_area_id = s.area_id AND w.status IN ('DONE', 'FALSE_ALARM') AND w.accepted_at IS NOT NULL
                       AND w.completed_at >= s.starts_at AND w.completed_at < s.ends_at) AS "mttrMinutes",
                   (SELECT coalesce(round(sum(extract(epoch FROM l.ended_at - l.started_at)) / 60), 0)::int
                     FROM work_order_labor l JOIN work_orders w ON w.id = l.work_order_id
                     WHERE w.assigned_area_id = s.area_id AND l.started_at >= s.starts_at AND l.started_at < s.ends_at) AS "laborMinutes",
                   EXISTS (SELECT 1 FROM shift_handovers h WHERE h.shift_id = s.id) AS "handedOver"
            FROM shifts s JOIN areas a ON a.id = s.area_id JOIN shift_definitions d ON d.id = s.shift_definition_id
            WHERE s.work_date BETWEEN ? AND ? AND s.starts_at < now() AND (?::text IS NULL OR a.code = ?::text)
            ORDER BY s.starts_at DESC, a.code""";

    private static final String TOTALS = """
            WITH r AS (SELECT (?::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS t0,
                              (?::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS t1),
                 w AS (SELECT w.* FROM work_orders w JOIN areas a ON a.id = w.assigned_area_id
                       WHERE (?::text IS NULL OR a.code = ?::text))
            SELECT (SELECT count(*) FROM alerts x JOIN machines m ON m.id = x.machine_id JOIN areas a ON a.id = m.area_id, r
                     WHERE x.opened_at >= r.t0 AND x.opened_at < r.t1 AND (?::text IS NULL OR a.code = ?::text))::int AS "alertsOpened",
                   (SELECT count(*) FROM w, r WHERE w.created_at >= r.t0 AND w.created_at < r.t1)::int AS "workOrdersCreated",
                   (SELECT count(*) FROM w, r WHERE w.status IN ('DONE', 'FALSE_ALARM') AND w.completed_at >= r.t0
                       AND w.completed_at < r.t1)::int AS "workOrdersClosed",
                   (SELECT count(*) FROM w WHERE w.status IN ('PENDING_ACCEPT', 'IN_PROGRESS') AND w.due_at < now())::int AS "overdueOpen",
                   (SELECT round(avg(extract(epoch FROM w.accepted_at - w.created_at)) / 60)::int FROM w, r
                     WHERE w.accepted_at >= r.t0 AND w.accepted_at < r.t1) AS "mttaMinutes",
                   (SELECT round(avg(extract(epoch FROM w.completed_at - w.accepted_at)) / 60)::int FROM w, r
                     WHERE w.status IN ('DONE', 'FALSE_ALARM') AND w.accepted_at IS NOT NULL
                       AND w.completed_at >= r.t0 AND w.completed_at < r.t1) AS "mttrMinutes"
            """;

    private final Rows rows;
    private final PmScheduler pm;

    public ReportController(Rows rows, PmScheduler pm) {
        this.rows = rows;
        this.pm = pm;
    }

    @GetMapping("/reports/shifts")
    public Map<String, Object> shifts(@RequestParam LocalDate from, @RequestParam LocalDate to,
                                      @RequestParam(required = false) String area, CurrentUser user) {
        user.requireRole(CurrentUser.SUPERVISOR_ROLES);
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) > 62) {
            throw ApiException.unprocessable("Khoảng ngày không hợp lệ (tối đa 62 ngày).");
        }
        String a = area == null || area.isBlank() ? null : area;
        return Map.of("totals", rows.one(TOTALS, from, to, a, a, a, a),
                "shifts", rows.list(PER_SHIFT, from, to, a, a));
    }

    /** Chạy job sinh lệnh PM ngay (demo / sau khi thêm kế hoạch). */
    @PostMapping("/pm-plans/generate")
    public Map<String, Object> generatePm(CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        List<String> created = pm.generate();
        return Map.of("created", created);
    }
}
