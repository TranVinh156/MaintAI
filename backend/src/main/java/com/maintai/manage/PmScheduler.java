package com.maintai.manage;

import com.maintai.common.Events;
import com.maintai.config.AppProperties;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Sinh lệnh công việc PM từ kế hoạch (giai đoạn 3). Quy tắc (docs/thiet-ke-phan-he-quan-ly.md mục 3):
 * <ul>
 *   <li>kế hoạch đến hạn trong PM_LEAD_DAYS ngày tới;</li>
 *   <li>bỏ qua nếu kế hoạch còn lệnh PM chưa xong (không chồng lệnh);</li>
 *   <li>quá hạn thì dồn về hôm nay (một lệnh, không sinh bù từng kỳ đã lỡ);</li>
 *   <li>giao theo khu của máy, chứng chỉ bắt buộc lấy từ mẫu checklist của kế hoạch.</li>
 * </ul>
 * Chạy lại hay chạy song song đều an toàn: advisory lock + UNIQUE (pm_plan_id, pm_due_on) ở V005.
 */
@Component
@Profile("api")
public class PmScheduler {
    private static final Logger log = LoggerFactory.getLogger(PmScheduler.class);
    private static final DateTimeFormatter DM = DateTimeFormatter.ofPattern("dd/MM");

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Events events;
    private final AppProperties props;
    private final int leadDays;

    public PmScheduler(JdbcTemplate jdbc, TransactionTemplate tx, Events events, AppProperties props,
                       @Value("${PM_LEAD_DAYS:3}") int leadDays) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.events = events;
        this.props = props;
        this.leadDays = Math.max(0, leadDays);
    }

    @Scheduled(initialDelayString = "${PM_INITIAL_DELAY_MS:30000}", fixedDelayString = "${PM_INTERVAL_MS:3600000}")
    public void run() {
        try {
            List<String> created = generate();
            if (!created.isEmpty()) {
                log.info("PM: đã sinh {} lệnh công việc: {}", created.size(), created);
            }
        } catch (RuntimeException e) {
            log.error("PM scheduler lỗi", e);
        }
    }

    public List<String> generate() {
        LocalDate today = LocalDate.now(props.zone());
        UUID trace = UUID.randomUUID();
        List<String> created = new ArrayList<>();
        tx.executeWithoutResult(s -> {
            Boolean locked = jdbc.queryForObject("SELECT pg_try_advisory_xact_lock(hashtext('maintai.pm_scheduler'))", Boolean.class);
            if (!Boolean.TRUE.equals(locked)) {
                return; // tiến trình khác đang chạy
            }
            events.actor(null, trace, "Sinh tự động từ kế hoạch PM");
            List<Map<String, Object>> due = jdbc.queryForList("""
                    SELECT d.pm_plan_id, d.next_due_on, p.title, p.machine_id, p.checklist_template_id, m.area_id
                    FROM v_pm_due d
                    JOIN pm_plans p ON p.id = d.pm_plan_id
                    JOIN machines m ON m.id = p.machine_id
                    WHERE d.next_due_on <= ?::date + ? AND NOT d.has_open_work_order AND m.decommissioned_on IS NULL
                    ORDER BY d.next_due_on, d.pm_plan_id""", today, leadDays);
            for (Map<String, Object> p : due) {
                LocalDate dueOn = ((java.sql.Date) p.get("next_due_on")).toLocalDate();
                if (dueOn.isBefore(today)) {
                    dueOn = today;
                }
                List<Map<String, Object>> wo = jdbc.queryForList("""
                        INSERT INTO work_orders (origin, pm_plan_id, pm_due_on, machine_id, assigned_area_id, title, priority, due_at)
                        VALUES ('PM', ?, ?, ?, ?, ?, 3, (?::date + time '23:59') AT TIME ZONE ?)
                        ON CONFLICT DO NOTHING RETURNING id, code""",
                        p.get("pm_plan_id"), dueOn, p.get("machine_id"), p.get("area_id"),
                        p.get("title") + " · " + dueOn.format(DM), dueOn, props.zone().getId());
                if (wo.isEmpty()) {
                    continue;
                }
                Object woId = wo.get(0).get("id");
                jdbc.update("""
                        INSERT INTO work_order_items (work_order_id, ordinal, template_item_id, label)
                        SELECT ?, i.ordinal, i.id, i.label FROM checklist_template_items i WHERE i.template_id = ? ORDER BY i.ordinal""",
                        woId, p.get("checklist_template_id"));
                jdbc.update("""
                        INSERT INTO work_order_required_skills (work_order_id, skill_code)
                        SELECT ?, skill_code FROM checklist_template_skills WHERE template_id = ?""",
                        woId, p.get("checklist_template_id"));
                jdbc.update("""
                        INSERT INTO audit_log (actor_kind, action, object_type, object_id, trace_id, details)
                        VALUES ('SYSTEM', 'work_order.create', 'work_order', ?, ?, ?::jsonb)""",
                        String.valueOf(woId), trace, events.toJson(Map.of("pmPlan", p.get("pm_plan_id"), "dueOn", dueOn.toString())));
                String code = (String) wo.get(0).get("code");
                events.notify(Map.of("type", "work_order.created", "workOrderId", code));
                created.add(code);
            }
        });
        return created;
    }
}
