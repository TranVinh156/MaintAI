package com.maintai.ops;

import com.maintai.common.Events;
import com.maintai.config.AppProperties;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Health checker (UC16 "Phát hiện thiết bị mất kết nối") và chuyển cấp quá hạn ACK, chạy nền trong Server.
 * <ul>
 *   <li>máy đang trong ca không gửi dữ liệu quá STALE_AFTER_S => STALE + cảnh báo CONNECTION_LOST
 *       (fn_alert_open khử trùng: tối đa một cảnh báo đang mở cho mỗi máy/loại);</li>
 *   <li>(tuỳ chọn ALERT_AUTO_ESCALATE) cảnh báo OPEN quá hạn ACK => ESCALATED do hệ thống.</li>
 * </ul>
 */
@Component
@Profile("api")
public class Watchdog {
    private static final Logger log = LoggerFactory.getLogger(Watchdog.class);

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Events events;
    private final AppProperties props;

    public Watchdog(JdbcTemplate jdbc, TransactionTemplate tx, Events events, AppProperties props) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.events = events;
        this.props = props;
    }

    @Scheduled(initialDelayString = "${maintai.watchdog-interval-seconds:60}000",
               fixedDelayString = "${maintai.watchdog-interval-seconds:60}000")
    public void run() {
        if (!props.watchdogEnabled()) {
            return;
        }
        try {
            int stale = checkStaleMachines();
            int escalated = props.alertAutoEscalate() ? escalateOverdue() : 0;
            if (stale > 0 || escalated > 0) {
                log.info("Watchdog: {} cảnh báo mất kết nối mới, {} chuyển cấp", stale, escalated);
            }
        } catch (RuntimeException e) {
            log.error("Watchdog lỗi", e);
        }
    }

    public int checkStaleMachines() {
        UUID trace = UUID.randomUUID();
        Integer opened = tx.execute(s -> {
            int n = 0;
            List<Map<String, Object>> machines = jdbc.queryForList("""
                    SELECT id, code FROM v_machine_overview
                    WHERE in_shift AND status <> 'STALE'
                      AND (last_seen_at IS NULL OR last_seen_at < now() - make_interval(secs => ?))""",
                    props.staleAfterSeconds());
            for (Map<String, Object> m : machines) {
                jdbc.query("SELECT fn_machine_set_status(?::bigint, 'STALE', ?::text, ?::uuid)", rs -> null,
                        m.get("id"), "không có dữ liệu > " + props.staleAfterSeconds() + "s trong ca", trace);
                Boolean isNew = jdbc.queryForObject(
                        "SELECT is_new FROM fn_alert_open(?::bigint, 'CONNECTION_LOST', 'SYSTEM', NULL, NULL, ?::uuid)",
                        Boolean.class, m.get("id"), trace);
                if (Boolean.TRUE.equals(isNew)) {
                    n++;
                }
                events.notify(Map.of("type", "machine.stale", "machineId", m.get("code")));
            }
            return n;
        });
        return opened == null ? 0 : opened;
    }

    public int escalateOverdue() {
        int n = 0;
        for (Map<String, Object> a : jdbc.queryForList("SELECT id, code, version FROM v_alert_queue WHERE ack_overdue")) {
            try {
                tx.executeWithoutResult(s -> {
                    jdbc.query("SELECT (fn_alert_transition(?::bigint, ?::int, 'ESCALATED', NULL, ?::uuid, 'Quá hạn ACK')).id",
                            rs -> null, a.get("id"), a.get("version"), UUID.randomUUID());
                    events.notify(Map.of("type", "alert.updated", "alertId", a.get("code"), "status", "escalated"));
                });
                n++;
            } catch (DataAccessException e) { // người dùng vừa ACK (MA409): bỏ qua
                log.info("Bỏ qua chuyển cấp {}: {}", a.get("code"), e.getMostSpecificCause().getMessage());
            }
        }
        return n;
    }
}
