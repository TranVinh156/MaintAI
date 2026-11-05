package com.maintai.ingest;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Chính sách ngưỡng đang ACTIVE (policy_versions) và mức độ luật data contract, cache ngắn để đổi policy có
 * hiệu lực trong vài giây mà không phải truy vấn ở mọi bản ghi.
 */
@Service
@Profile({"api", "seed"})
public class PolicyService {

    public record Policy(String version, String modelVersion, double watch, double alert) {
        /** Cùng quy tắc với ml/src/policy.py apply_policy: null => UNRELIABLE, không bao giờ NORMAL. */
        public String level(Double risk) {
            if (risk == null || risk.isNaN()) {
                return "UNRELIABLE";
            }
            if (risk >= alert) {
                return "INSPECT";
            }
            return risk >= watch ? "WATCH" : "NORMAL";
        }
    }

    private final JdbcTemplate jdbc;
    private volatile Policy policy;
    private volatile Instant policyAt = Instant.EPOCH;
    private volatile Map<String, String> severity = Map.of();
    private volatile Instant severityAt = Instant.EPOCH;

    public PolicyService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Policy active() {
        if (Duration.between(policyAt, Instant.now()).getSeconds() >= 30) {
            List<Policy> rows = jdbc.query(
                    "SELECT version, model_version, threshold_watch, threshold_alert FROM policy_versions WHERE status = 'active'",
                    (rs, i) -> new Policy(rs.getString(1), rs.getString(2), rs.getDouble(3), rs.getDouble(4)));
            policy = rows.isEmpty() ? null : rows.get(0);
            policyAt = Instant.now();
        }
        return policy;
    }

    public Map<String, String> severities() {
        if (Duration.between(severityAt, Instant.now()).getSeconds() >= 300) {
            severity = jdbc.query("SELECT code, severity FROM data_quality_rules", (rs, i) -> Map.entry(rs.getString(1), rs.getString(2)))
                    .stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
            severityAt = Instant.now();
        }
        return severity;
    }
}
