package com.maintai.common;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Ghi sự kiện và audit TRONG transaction hiện tại. pg_notify chỉ được gửi khi COMMIT thành công, nên thiết bị
 * không bao giờ nhận thông báo cho dữ liệu đã bị rollback.
 */
@Component
@Profile({"api", "seed"})
public class Events {
    public static final String CHANNEL = "maintai_events";

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public Events(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /**
     * Người thực hiện / trace / ghi chú cho các trigger lịch sử (work_order_events, V005). Chỉ có hiệu lực trong
     * transaction hiện tại (set_config is_local = true). userId null = hệ thống.
     */
    public void actor(Long userId, UUID trace, String note) {
        jdbc.query("""
                SELECT set_config('maintai.actor_user_id', ?, true), set_config('maintai.trace_id', ?, true),
                       set_config('maintai.note', ?, true)""", rs -> null,
                userId == null ? "" : String.valueOf(userId), trace == null ? "" : trace.toString(), note == null ? "" : note);
    }

    /**
     * Chạy ngay kiểm tra chứng chỉ (trigger trì hoãn của V006) để lỗi MA423 rơi vào câu lệnh hiện tại,
     * không phải lúc COMMIT.
     */
    public void checkQualified() {
        jdbc.execute("SET CONSTRAINTS work_orders_qualified, work_order_required_skills_qualified IMMEDIATE");
    }

    public void notify(Map<String, ?> event) {
        jdbc.query("SELECT pg_notify(?, ?)", rs -> null, CHANNEL, toJson(event));
    }

    public void audit(long userId, String action, String objectType, Object objectId, UUID trace, Map<String, ?> details) {
        jdbc.update("""
                INSERT INTO audit_log (actor_kind, actor_user_id, action, object_type, object_id, trace_id, details)
                VALUES ('USER', ?, ?, ?, ?, ?, ?::jsonb)""",
                userId, action, objectType, String.valueOf(objectId), trace, toJson(details));
    }

    public String toJson(Object o) {
        try {
            return json.writeValueAsString(o);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
