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
 * Chính sách ngưỡng đang ACTIVE (policy_versions) kèm quyết định hybrid đang ACTIVE của chính policy đó
 * (decision_versions, V011), và mức độ luật data contract. Cache ngắn để đổi policy có hiệu lực trong vài giây mà
 * không phải truy vấn ở mọi bản ghi. Policy và quyết định đọc trong MỘT câu truy vấn nên không bao giờ lẫn quyết
 * định của policy này với ngưỡng của policy khác.
 */
@Service
@Profile({"api", "seed"})
public class PolicyService {

    /**
     * Cấu hình hybrid (ml/src/hybrid.py): luật lõi nâng INSPECT, cửa sổ mòn dao nâng NORMAL lên WATCH khi điểm ML
     * đạt cổng. rulesVersion là bộ luật mà cổng được chọn trên đó (xem {@link RuleEngine#RULES_VERSION}).
     */
    public record Decision(String version, boolean coreInspect, boolean twfWatch, double twfMinRisk, String rulesVersion) {}

    /** decision null: chưa đăng ký quyết định hybrid cho policy này, chỉ policy và luật lõi (cách chạy trước V011). */
    public record Policy(String version, String modelVersion, double watch, double alert, Decision decision) {
        public Policy(String version, String modelVersion, double watch, double alert) {
            this(version, modelVersion, watch, alert, null);
        }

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
            List<Policy> rows = jdbc.query("""
                    SELECT p.version, p.model_version, p.threshold_watch, p.threshold_alert,
                           d.version AS decision, d.core_inspect, d.twf_watch, d.twf_min_risk, d.rules_version
                    FROM policy_versions p
                    LEFT JOIN decision_versions d ON d.policy_version = p.version AND d.status = 'active'
                    WHERE p.status = 'active'""",
                    (rs, i) -> new Policy(rs.getString(1), rs.getString(2), rs.getDouble(3), rs.getDouble(4),
                            rs.getString("decision") == null ? null : new Decision(rs.getString("decision"),
                                    rs.getBoolean("core_inspect"), rs.getBoolean("twf_watch"), rs.getDouble("twf_min_risk"),
                                    rs.getString("rules_version"))));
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
