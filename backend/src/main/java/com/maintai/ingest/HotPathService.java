package com.maintai.ingest;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.common.ApiException;
import com.maintai.common.Events;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Hot path: một bản ghi cảm biến đi qua bước 1–10 của kiến trúc.
 * <pre>
 *  (3)  data contract (C2) rồi gọi ML Component
 *  (4)  ML trả risk_score + loại hỏng; server áp policy và quyết định hybrid đang active (decision_versions):
 *       doer-checker của Rule Engine (C4) và tầng WATCH cho cửa sổ mòn dao (ml/src/hybrid.py)
 *  (5–6) kết quả gộp được trả về và phát qua SSE tới thiết bị của KTV / trưởng ca
 *  (8)  lưu bản ghi, dự đoán, giải thích, trạng thái máy, cảnh báo trong MỘT transaction
 *  (10) cảnh báo FAILURE_RISK mới => trigger DB tạo job brief + event outbox (V003)
 * </pre>
 * Gọi ML nằm NGOÀI transaction để không giữ kết nối DB khi chờ mạng. Mọi ghi DB nằm trong một transaction:
 * bản ghi luôn được lưu đủ trước lần gửi kế tiếp của sensor, hoặc không lưu gì.
 */
@Service
@Profile({"api", "seed"})
public class HotPathService {
    private static final Logger log = LoggerFactory.getLogger(HotPathService.class);
    private static final Map<String, String> LEVEL_TO_MACHINE_STATUS =
            Map.of("INSPECT", "AT_RISK", "WATCH", "WATCH", "NORMAL", "NORMAL", "UNRELIABLE", "DEGRADED");

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final MlClient ml;
    private final PolicyService policies;
    private final Events events;

    public HotPathService(JdbcTemplate jdbc, TransactionTemplate tx, MlClient ml, PolicyService policies, Events events) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.ml = ml;
        this.policies = policies;
        this.events = events;
    }

    public record Reading(String machineCode, long seq, OffsetDateTime measuredAt, Integer sourceRowId,
                          JsonNode values, JsonNode raw) {}

    /** Quyết định dự đoán (không ghi DB). */
    record Decision(String mode, String level, String errorCode, Double risk, String modelVersion,
                    String policyVersion, String decisionVersion, RuleEngine.Flags flags, MlClient.Result ml,
                    String alertSource) {}

    /** Phiên bản quyết định đã báo lệch luật, để chỉ ghi log một lần cho mỗi phiên bản. */
    private volatile String rulesMismatchLogged;
    private volatile String contractMismatchLogged;

    /**
     * Quyết định hybrid chỉ dùng được khi cổng TWF của nó được chọn trên đúng bộ luật backend đang chạy. Lệch thì bỏ
     * quyết định (chỉ policy + luật lõi, như trước V011) và ghi lỗi, không áp cổng chọn cho luật khác.
     */
    PolicyService.Decision usableDecision(PolicyService.Policy policy) {
        PolicyService.Decision dec = policy.decision();
        if (dec == null || RuleEngine.RULES_VERSION.equals(dec.rulesVersion())) {
            return dec;
        }
        if (!dec.version().equals(rulesMismatchLogged)) {
            rulesMismatchLogged = dec.version();
            log.error("Quyết định {} chọn trên luật {} nhưng backend chạy luật {}: bỏ quyết định, chỉ dùng policy và luật lõi",
                    dec.version(), dec.rulesVersion(), RuleEngine.RULES_VERSION);
        }
        return null;
    }

    Decision decide(DataContract.Result cr, String machineType) {
        if (cr.isInvalid()) {
            // FR-08: dữ liệu lỗi không bao giờ rơi về NORMAL.
            return new Decision("ERROR", "UNRELIABLE", "INVALID_INPUT", null, null, null, null, null, null, null);
        }
        RuleEngine.Flags flags = RuleEngine.evaluate(cr, machineType);
        PolicyService.Policy policy = policies.active();
        MlClient.Result res = null;
        String error = null;
        try {
            res = ml.predict(cr.modelRecord(machineType), true);
            if (!DataContract.CONTRACT_VERSION.equals(res.contractVersion())) {
                // Hai phía hiểu bản ghi khác nhau (khoảng hợp lệ, đặc trưng): kể cả kết luận UNRELIABLE của ML cũng
                // không dùng được, chấm bằng luật như khi ML lỗi.
                error = "CONTRACT_MISMATCH";
                if (!String.valueOf(res.contractVersion()).equals(contractMismatchLogged)) {
                    contractMismatchLogged = String.valueOf(res.contractVersion());
                    log.error("ML dùng data contract {} nhưng Server dùng {}: chấm bằng Rule Engine tới khi hai phía khớp",
                            res.contractVersion(), DataContract.CONTRACT_VERSION);
                }
            } else if (!res.ok()) {
                error = "ML_UNRELIABLE";
            } else if (policy == null) {
                error = "NO_ACTIVE_POLICY";
            } else if (!policy.modelVersion().equals(res.modelVersion())) {
                error = "POLICY_MODEL_MISMATCH";
                log.error("Policy {} thuộc model {} nhưng ML đang phục vụ {}", policy.version(), policy.modelVersion(),
                        res.modelVersion());
            }
        } catch (MlClient.MlUnavailable e) {
            error = "ML_UNAVAILABLE";
            log.warn("ML không khả dụng, dùng Rule Engine: {}", e.getMessage());
        }

        if (error == null) {
            // Bảng quyết định của ml/src/hybrid.py decide(): ML >= alert -> INSPECT; luật lõi -> INSPECT (doer-checker);
            // ML >= watch -> WATCH; cửa sổ mòn dao và ML >= cổng TWF -> WATCH; còn lại NORMAL.
            PolicyService.Decision dec = usableDecision(policy);
            String level = policy.level(res.riskScore());
            String source = "ML";
            boolean coreInspect = dec == null || dec.coreInspect();
            if (coreInspect && flags.core() && ("NORMAL".equals(level) || "WATCH".equals(level))) {
                level = "INSPECT"; // doer-checker
                source = "RULE";
            } else if (dec != null && dec.twfWatch() && "NORMAL".equals(level) && flags.twf()
                    && res.riskScore() >= dec.twfMinRisk()) {
                level = "WATCH"; // nhắc lịch thay dao, không mở cảnh báo
                source = "RULE_TWF";
            }
            return new Decision("ML", level, null, res.riskScore(), res.modelVersion(), policy.version(),
                    dec == null ? null : dec.version(), flags, res, source);
        }
        // Dự phòng bằng luật. Model từ chối bản ghi (ngoài miền) mà luật không bắt được => UNRELIABLE.
        String level = flags.core() ? "INSPECT" : "ML_UNRELIABLE".equals(error) ? "UNRELIABLE" : "NORMAL";
        return new Decision("RULE_FALLBACK", level, error, null, null, null, null, flags, res, "RULE");
    }

    static String failureType(Decision d) {
        if ("ML".equals(d.alertSource()) && d.ml() != null && !d.ml().failureTypeScores().isEmpty()) {
            return d.ml().topFailureType();
        }
        return d.flags() == null ? null : d.flags().primary();
    }

    public Map<String, Object> ingest(Reading r, UUID trace, OffsetDateTime receivedAtOverride) {
        OffsetDateTime receivedAt = receivedAtOverride != null ? receivedAtOverride : OffsetDateTime.now(ZoneOffset.UTC);

        List<String> leaked = DataContract.findLabelKeys(r.raw());
        if (!leaked.isEmpty()) {
            throw ApiException.unprocessable("Payload chứa cột nhãn bị cấm: " + String.join(", ", leaked));
        }

        record Machine(long id, String type, boolean decommissioned, Long dupId) {}
        List<Machine> found = jdbc.query("""
                SELECT m.id, m.machine_type_code, m.decommissioned_on IS NOT NULL AS gone,
                       (SELECT r.id FROM sensor_readings r WHERE r.machine_id = m.id AND r.seq = ?) AS dup_id
                FROM machines m WHERE m.code = ?""",
                (rs, i) -> new Machine(rs.getLong(1), rs.getString(2), rs.getBoolean(3), rs.getObject(4, Long.class)),
                r.seq(), r.machineCode());
        if (found.isEmpty() || found.get(0).decommissioned()) {
            throw ApiException.notFound("máy " + r.machineCode() + " (hoặc máy đã ngừng sử dụng)");
        }
        Machine m = found.get(0);
        if (m.dupId() != null) {
            return existing(m.dupId());
        }

        List<Map<String, Number>> previous = jdbc.query("""
                SELECT air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min
                FROM sensor_readings WHERE machine_id = ? ORDER BY received_at DESC, id DESC LIMIT ?""",
                (rs, i) -> {
                    Map<String, Number> p = new LinkedHashMap<>();
                    for (DataContract.Field f : DataContract.FIELDS) {
                        p.put(f.column(), (Number) rs.getObject(f.column()));
                    }
                    return p;
                }, m.id(), DataContract.STUCK_WINDOW - 1);

        DataContract.Result cr = DataContract.check(r.values(), r.measuredAt(), receivedAt, previous, policies.severities());
        Decision d = decide(cr, m.type());
        String level = d.level();
        String machineStatus = !"ML".equals(d.mode()) && !"INSPECT".equals(level) ? "DEGRADED"
                : LEVEL_TO_MACHINE_STATUS.get(level);

        Map<String, Object> result = tx.execute(status -> {
            Map<String, Number> v = cr.values();
            List<Long> ids = jdbc.queryForList("""
                    INSERT INTO sensor_readings (machine_id, seq, trace_id, source_row_id, measured_at, received_at,
                        air_temp_k, process_temp_k, rotational_speed_rpm, torque_nm, tool_wear_min, raw, quality_status)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?)
                    ON CONFLICT (machine_id, seq) DO NOTHING RETURNING id""", Long.class,
                    m.id(), r.seq(), trace, r.sourceRowId(), ts(r.measuredAt()), ts(receivedAt),
                    v.get("air_temp_k"), v.get("process_temp_k"), v.get("rotational_speed_rpm"), v.get("torque_nm"),
                    v.get("tool_wear_min"), events.toJson(r.raw()), cr.qualityStatus());
            if (ids.isEmpty()) {
                return null; // gửi lại đồng thời: bản kia đã ghi trước
            }
            long readingId = ids.get(0);
            cr.issues().forEach((rule, issue) -> jdbc.update(
                    "INSERT INTO reading_quality_issues (reading_id, rule_code, field_name, detail) VALUES (?,?,?,?)",
                    readingId, rule, issue.field(), issue.detail()));

            Long predictionId = jdbc.queryForObject("""
                    INSERT INTO predictions (reading_id, mode, model_version, policy_version, decision_version, alert_source,
                        risk_score, alert_level, rule_label, latency_ms, error_code, created_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id""", Long.class,
                    readingId, d.mode(), d.modelVersion(), d.policyVersion(), d.decisionVersion(), d.alertSource(),
                    d.risk(), level,
                    d.flags() == null ? null : d.flags().core(), d.ml() == null ? null : (float) d.ml().latencyMs(),
                    d.errorCode(), ts(receivedAt));

            if ("ML".equals(d.mode())) {
                d.ml().failureTypeScores().forEach((code, score) -> jdbc.update(
                        "INSERT INTO prediction_failure_type_scores VALUES (?,?,?)", predictionId, code, score));
                if ("WATCH".equals(level) || "INSPECT".equals(level)) {
                    int rank = 1;
                    for (MlClient.Explanation e : d.ml().explanations().subList(0, Math.min(3, d.ml().explanations().size()))) {
                        jdbc.update("INSERT INTO prediction_explanations VALUES (?,?,?,?,?)",
                                predictionId, rank++, e.feature(), e.value(), e.contribution());
                    }
                }
            }
            if (d.flags() != null) {
                for (String code : d.flags().hits()) {
                    jdbc.update("INSERT INTO prediction_rule_hits VALUES (?,?)", predictionId, code);
                }
            }
            jdbc.query("SELECT fn_machine_set_status(?::bigint, ?::text, ?::text, ?::uuid)", rs -> null,
                    m.id(), machineStatus, d.mode() + ":" + level, trace);

            Map<String, Object> alert = null;
            if ("INSPECT".equals(level)) {
                alert = openAlert(m.id(), "FAILURE_RISK", d.alertSource(), failureType(d), readingId, trace);
            } else if (cr.isInvalid()) {
                alert = openAlert(m.id(), "DATA_QUALITY", "SYSTEM", null, readingId, trace);
            }

            Map<String, Object> event = new LinkedHashMap<>();
            event.put("type", "reading.ingested");
            event.put("machineId", r.machineCode());
            event.put("level", level);
            event.put("machineStatus", machineStatus);
            if (alert != null) {
                event.put("alertId", alert.get("id"));
                event.put("alertIsNew", alert.get("isNew"));
            }
            events.notify(event);

            Map<String, Object> prediction = new LinkedHashMap<>();
            prediction.put("mode", d.mode());
            prediction.put("riskScore", d.risk());
            prediction.put("alertLevel", level);
            prediction.put("modelVersion", d.modelVersion());
            prediction.put("policyVersion", d.policyVersion());
            prediction.put("decisionVersion", d.decisionVersion());
            prediction.put("alertSource", d.alertSource());
            prediction.put("errorCode", d.errorCode());
            prediction.put("failureTypeScores", "ML".equals(d.mode()) ? d.ml().failureTypeScores() : null);
            if (d.flags() != null) {
                prediction.put("ruleHits", d.flags().hits());
            }

            List<Map<String, Object>> issues = new ArrayList<>();
            cr.issues().forEach((rule, issue) -> {
                Map<String, Object> i = new LinkedHashMap<>();
                i.put("rule", rule);
                i.put("field", issue.field());
                i.put("detail", issue.detail());
                issues.add(i);
            });

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("readingId", readingId);
            out.put("traceId", trace.toString());
            out.put("duplicate", false);
            out.put("machineId", r.machineCode());
            out.put("qualityStatus", cr.qualityStatus());
            out.put("issues", issues);
            out.put("prediction", prediction);
            out.put("machineStatus", machineStatus);
            out.put("alert", alert);
            return out;
        });
        if (result == null) {
            Long id = jdbc.queryForObject("SELECT id FROM sensor_readings WHERE machine_id = ? AND seq = ?", Long.class,
                    m.id(), r.seq());
            return existing(id);
        }
        return result;
    }

    private Map<String, Object> openAlert(long machineId, String kind, String source, String failureType, long readingId,
                                          UUID trace) {
        // Hai câu lệnh riêng: snapshot của một câu SELECT không thấy dòng alerts do hàm trong chính câu đó chèn.
        Map<String, Object> opened = jdbc.queryForMap(
                "SELECT alert_id, is_new FROM fn_alert_open(?::bigint, ?::text, ?::text, ?::text, ?::bigint, ?::uuid)",
                machineId, kind, source, failureType, readingId, trace);
        Map<String, Object> a = new LinkedHashMap<>();
        a.put("id", jdbc.queryForObject("SELECT code FROM alerts WHERE id = ?", String.class, opened.get("alert_id")));
        a.put("isNew", opened.get("is_new"));
        a.put("kind", kind);
        return a;
    }

    /**
     * Simulator gửi lại (at-least-once): trả kết quả đã lưu, không ghi thêm gì.
     * QA-API-01: cùng nội dung với lần gửi đầu — lỗi data contract, điểm theo loại hỏng, luật kích hoạt, cảnh báo.
     */
    @SuppressWarnings("unchecked")
    private Map<String, Object> existing(long readingId) {
        Map<String, Object> result = storedReading(readingId);
        Map<String, Object> prediction = (Map<String, Object>) result.get("prediction");
        String mode = (String) prediction.get("mode");

        result.put("issues", jdbc.query(
                "SELECT rule_code, field_name, detail FROM reading_quality_issues WHERE reading_id = ? ORDER BY rule_code",
                (rs, i) -> {
                    Map<String, Object> issue = new LinkedHashMap<>();
                    issue.put("rule", rs.getString(1));
                    issue.put("field", rs.getString(2));
                    issue.put("detail", rs.getString(3));
                    return issue;
                }, readingId));

        Map<String, Double> scores = new LinkedHashMap<>();
        jdbc.query("""
                SELECT s.failure_type_code, s.score FROM prediction_failure_type_scores s
                JOIN predictions p ON p.id = s.prediction_id WHERE p.reading_id = ? AND p.purpose = 'SERVING'
                ORDER BY s.failure_type_code""", rs -> {
            scores.put(rs.getString(1), rs.getDouble(2));
        }, readingId);
        prediction.put("failureTypeScores", "ML".equals(mode) ? scores : null);
        if (!"ERROR".equals(mode)) {
            prediction.put("ruleHits", jdbc.queryForList("""
                    SELECT h.failure_type_code FROM prediction_rule_hits h
                    JOIN predictions p ON p.id = h.prediction_id WHERE p.reading_id = ? AND p.purpose = 'SERVING'
                    ORDER BY array_position(ARRAY['TWF','HDF','PWF','OSF'], h.failure_type_code)""", String.class, readingId));
        }

        List<Map<String, Object>> alert = jdbc.query("""
                SELECT a.code, a.kind, (a.trigger_reading_id = ?) AS opened_here FROM alerts a
                WHERE a.trigger_reading_id = ? OR a.id IN (SELECT alert_id FROM alert_repeat_hits WHERE reading_id = ?)
                ORDER BY a.id DESC LIMIT 1""", (rs, i) -> {
            Map<String, Object> a = new LinkedHashMap<>();
            a.put("id", rs.getString("code"));
            a.put("isNew", rs.getBoolean("opened_here"));
            a.put("kind", rs.getString("kind"));
            return a;
        }, readingId, readingId, readingId);
        result.put("alert", alert.isEmpty() ? null : alert.get(0));
        return result;
    }

    private Map<String, Object> storedReading(long readingId) {
        return jdbc.queryForObject("""
                SELECT r.id, r.trace_id, r.quality_status, m.code, m.status, p.mode, p.risk_score, p.alert_level,
                       p.model_version, p.policy_version, p.decision_version, p.alert_source, p.error_code
                FROM sensor_readings r JOIN machines m ON m.id = r.machine_id
                LEFT JOIN predictions p ON p.reading_id = r.id AND p.purpose = 'SERVING'
                WHERE r.id = ?""", (rs, i) -> {
            Map<String, Object> prediction = new LinkedHashMap<>();
            prediction.put("mode", rs.getString("mode"));
            prediction.put("riskScore", rs.getObject("risk_score", Double.class));
            prediction.put("alertLevel", rs.getString("alert_level"));
            prediction.put("modelVersion", rs.getString("model_version"));
            prediction.put("policyVersion", rs.getString("policy_version"));
            prediction.put("decisionVersion", rs.getString("decision_version"));
            prediction.put("alertSource", rs.getString("alert_source"));
            prediction.put("errorCode", rs.getString("error_code"));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("readingId", rs.getLong("id"));
            out.put("traceId", rs.getString("trace_id"));
            out.put("duplicate", true);
            out.put("machineId", rs.getString("code"));
            out.put("qualityStatus", rs.getString("quality_status"));
            out.put("issues", List.of());
            out.put("prediction", prediction);
            out.put("machineStatus", rs.getString("status"));
            return out;
        }, readingId);
    }

    private static Timestamp ts(OffsetDateTime t) {
        return t == null ? null : Timestamp.from(t.toInstant());
    }
}
