package com.maintai.ops;

import com.maintai.common.ApiException;
import com.maintai.config.AppProperties;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.security.CurrentUser;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Maintenance Brief (UC07–UC09). Server chỉ ĐỌC checklist mà Guard đã lưu (bước 15 → server → thiết bị):
 * khối an toàn nguyên văn trước, rồi các bước được Guard chấp nhận kèm trích dẫn sổ tay.
 */
@Service
@Profile("api")
public class BriefService {
    static final String HANDBOOK = "HANDBOOK";

    private static final String EQUIPMENT_SQL = """
            SELECT q.code, q.machine_code, q.kind, q.source, q.failure_type_code, q.failure_type_name, q.hit_count,
                   q.cause_factors, m.machine_type_code, r.id AS reading_id, r.received_at, r.quality_status,
                   p.id AS prediction_id, p.mode AS prediction_mode, p.risk_score, p.model_version
            FROM v_alert_queue q
            JOIN alerts a ON a.id = q.id
            JOIN machines m ON m.id = a.machine_id
            LEFT JOIN sensor_readings r ON r.id = a.trigger_reading_id
            LEFT JOIN LATERAL (SELECT * FROM predictions p WHERE p.reading_id = a.trigger_reading_id AND p.purpose = 'SERVING'
                               ORDER BY p.id DESC LIMIT 1) p ON true
            WHERE q.id = ?""";
    /** 5 cảm biến gốc của bản ghi, nhãn và đơn vị lấy từ feature_definitions (cùng nguồn với yếu tố rủi ro). */
    private static final String READINGS_SQL = """
            SELECT fd.name, fd.label_vi, fd.unit, v.value
            FROM sensor_readings r
            CROSS JOIN LATERAL (VALUES (1, 'Air temperature [K]', r.air_temp_k),
                                       (2, 'Process temperature [K]', r.process_temp_k),
                                       (3, 'Rotational speed [rpm]', r.rotational_speed_rpm::double precision),
                                       (4, 'Torque [Nm]', r.torque_nm),
                                       (5, 'Tool wear [min]', r.tool_wear_min::double precision)) v(ord, name, value)
            JOIN feature_definitions fd ON fd.name = v.name
            WHERE r.id = ? ORDER BY v.ord""";
    private static final String RULE_HITS_SQL = """
            SELECT ft.code || ' · ' || ft.name_vi AS label
            FROM prediction_rule_hits h JOIN failure_types ft ON ft.code = h.failure_type_code
            WHERE h.prediction_id = ? ORDER BY ft.code""";

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;
    private final Mappers map;

    public BriefService(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events, AppProperties props) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
        this.map = new Mappers(props.zone());
    }

    private Map<String, Object> latest(Object alertId) {
        return rows.one("""
                SELECT b.id, b.status, b.content_id, b.error_message, b.fallback_reason, c.kind AS content_kind, c.summary,
                       c.llm_provider, c.llm_model, c.kb_version
                FROM briefs b LEFT JOIN brief_contents c ON c.id = b.content_id
                WHERE b.alert_id = ?
                ORDER BY (b.status IN ('READY', 'INSUFFICIENT_EVIDENCE', 'FALLBACK')) DESC, b.requested_at DESC, b.id DESC
                LIMIT 1""", alertId);
    }

    public Map<String, Object> forAlertId(Object alertId) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("recommendations", List.of());
        out.put("references", List.of());
        out.put("status", "NONE");
        if (alertId == null) {
            return out;
        }
        // Có ngay cả khi brief còn đang soạn: số đo không phụ thuộc LLM.
        out.put("equipmentStatus", equipmentStatus(alertId));
        Map<String, Object> b = latest(alertId);
        Map<String, Object> newest = newest(alertId);
        out.put("canRegenerate", regenerateBlocker(b, newest) == null);
        // latest() ưu tiên brief đã xong, nên khi đang soạn lại KTV vẫn thấy nội dung cũ; báo cho FE biết có lần soạn
        // mới hơn (đang chạy, hoặc vừa lỗi) đứng sau nội dung đang hiển thị.
        if (b != null && newest != null && !newest.get("id").equals(b.get("id"))) {
            Map<String, Object> regen = new LinkedHashMap<>();
            regen.put("status", newest.get("status"));
            regen.put("error", newest.get("error_message"));
            out.put("regeneration", regen);
        }
        if (b == null) {
            return out;
        }
        out.put("status", b.get("status"));
        out.put("briefId", b.get("id"));
        out.put("kind", b.get("content_kind"));
        out.put("summary", b.get("summary"));
        out.put("llmProvider", b.get("llm_provider"));
        out.put("llmModel", b.get("llm_model"));
        out.put("kbVersion", b.get("kb_version"));
        out.put("error", b.get("error_message"));
        // INSUFFICIENT_EVIDENCE / FALLBACK: vì sao chỉ có checklist chuẩn (yêu cầu 2.3: phải thông báo), viết cho KTV.
        out.put("fallbackReason", b.get("fallback_reason"));
        if (b.get("content_id") == null) {
            return out;
        }

        List<Map<String, Object>> safety = rows.list(
                "SELECT ordinal, chunk_id FROM brief_safety_chunks WHERE content_id = ? ORDER BY ordinal", b.get("content_id"));
        List<Map<String, Object>> items = rows.list(
                "SELECT * FROM v_brief_display_items WHERE brief_id = ? ORDER BY ordinal, chunk_id", b.get("id"));
        Set<Long> chunkIds = new LinkedHashSet<>();
        safety.forEach(s -> chunkIds.add(((Number) s.get("chunk_id")).longValue()));
        items.stream().filter(i -> i.get("chunk_id") != null).forEach(i -> chunkIds.add(((Number) i.get("chunk_id")).longValue()));

        Map<Long, Map<String, Object>> refs = new LinkedHashMap<>();
        if (!chunkIds.isEmpty()) {
            String arr = chunkIds.stream().map(String::valueOf).collect(Collectors.joining(",", "{", "}"));
            for (Map<String, Object> r : rows.list("""
                    SELECT r.*, c.content, coalesce(k.points, '{}') AS key_points
                    FROM v_kb_chunk_refs r JOIN kb_chunks c ON c.id = r.chunk_id
                    LEFT JOIN LATERAL (SELECT array_agg(text ORDER BY ordinal) AS points FROM kb_chunk_key_points
                                       WHERE chunk_id = r.chunk_id) k ON true
                    WHERE r.chunk_id = ANY(?::bigint[])""", arr)) {
                refs.put(((Number) r.get("chunk_id")).longValue(), r);
            }
        }

        List<Map<String, Object>> recs = new ArrayList<>();
        Map<Long, String> recTitleByChunk = new LinkedHashMap<>();
        Map<Long, String> recOriginByChunk = new LinkedHashMap<>();
        for (Map<String, Object> s : safety) {
            long cid = ((Number) s.get("chunk_id")).longValue();
            Map<String, Object> r = refs.get(cid);
            String heading = (String) r.get("heading");
            String title = "An toàn · " + heading.substring(heading.lastIndexOf('·') + 1).trim();
            recs.add(rec("safety-" + cid, title, (String) r.get("content"), "chunk-" + cid, "SAFETY", HANDBOOK));
            recTitleByChunk.putIfAbsent(cid, title);
            recOriginByChunk.putIfAbsent(cid, HANDBOOK);
        }
        Set<Object> seen = new HashSet<>();
        for (Map<String, Object> i : items) {
            if (!seen.add(i.get("item_id"))) {
                continue; // nhiều trích dẫn: lấy trích dẫn đầu làm nguồn hiển thị
            }
            String title = "STEP".equals(i.get("kind")) ? (String) i.get("title") : "Điều chưa chắc chắn · " + i.get("title");
            Number cid = (Number) i.get("chunk_id");
            String origin = (String) i.get("origin");
            recs.add(rec("item-" + i.get("item_id"), title, (String) i.get("body"), cid == null ? "" : "chunk-" + cid,
                    (String) i.get("kind"), origin));
            if (cid != null) {
                recTitleByChunk.putIfAbsent(cid.longValue(), title);
                recOriginByChunk.putIfAbsent(cid.longValue(), origin);
            }
        }

        List<Map<String, Object>> references = new ArrayList<>();
        refs.forEach((cid, r) -> {
            boolean sample = Boolean.TRUE.equals(r.get("is_sample"));
            Map<String, Object> ref = new LinkedHashMap<>();
            ref.put("id", "chunk-" + cid);
            ref.put("documentTitle", r.get("document_title"));
            ref.put("section", r.get("heading"));
            ref.put("page", r.get("page_label") == null ? "—" : r.get("page_label"));
            ref.put("excerpt", r.get("content"));
            ref.put("sourceLabel", Boolean.TRUE.equals(r.get("is_safety")) ? "Quy định an toàn (nguyên văn)" : "Trích từ sổ tay bảo trì");
            ref.put("version", (sample ? "Bản mẫu " : "Phiên bản ") + r.get("doc_version"));
            ref.put("keyPoints", r.get("key_points"));
            ref.put("recommendationTitle", recTitleByChunk.getOrDefault(cid, ""));
            ref.put("recommendationOrigin", recOriginByChunk.get(cid));
            ref.put("isSample", sample);
            ref.put("citation", r.get("ref"));
            references.add(ref);
        });
        out.put("recommendations", recs);
        out.put("references", references);
        return out;
    }

    /**
     * "Tình trạng thiết bị" — yêu cầu 2.3: tóm tắt trạng thái thiết bị và tín hiệu cảm biến liên quan, giải thích ý nghĩa
     * cảnh báo. Hệ thống dựng từ bản ghi đã mở cảnh báo và dự đoán phục vụ, KHÔNG qua LLM: nội dung LLM được cache dùng
     * chung cho mọi máy cùng chữ ký (loại hỏng, loại máy, yếu tố rủi ro…), còn mã máy và số đo là của riêng cảnh báo này.
     * Luật con số của Guard cũng sẽ cắt mọi số đo nếu để LLM viết phần này.
     */
    @SuppressWarnings("unchecked")
    Map<String, Object> equipmentStatus(Object alertId) {
        Map<String, Object> a = rows.one(EQUIPMENT_SQL, alertId);
        if (a == null || !"FAILURE_RISK".equals(a.get("kind"))) {
            return null;
        }
        List<Map<String, Object>> factors = a.get("cause_factors") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
        Set<Object> factorFeatures = factors.stream().map(f -> f.get("feature")).collect(Collectors.toSet());
        List<Map<String, Object>> readings = new ArrayList<>();
        if (a.get("reading_id") != null) {
            for (Map<String, Object> r : rows.list(READINGS_SQL, a.get("reading_id"))) {
                String unit = (String) r.get("unit");
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("label", r.get("label_vi"));
                m.put("value", Mappers.number((Number) r.get("value"), Mappers.digitsFor(unit)));
                m.put("unit", unit);
                m.put("riskFactor", factorFeatures.contains(r.get("name")));
                readings.add(m);
            }
        }
        List<String> ruleHits = a.get("prediction_id") == null ? List.of()
                : rows.list(RULE_HITS_SQL, a.get("prediction_id")).stream().map(r -> (String) r.get("label")).toList();
        String model = (String) a.get("model_version");
        OffsetDateTime readAt = (OffsetDateTime) a.get("received_at");

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("alertId", a.get("code"));
        out.put("machineId", a.get("machine_code"));
        out.put("machineType", a.get("machine_type_code"));
        out.put("failureTypeCode", a.get("failure_type_code"));
        out.put("failureTypeName", a.get("failure_type_name"));
        out.put("source", a.get("source")); // ML | RULE
        out.put("riskScore", Mappers.pct((Number) a.get("risk_score"))); // của bản ghi mở cảnh báo, cùng thời điểm với số đo
        out.put("modelVersion", model != null ? model : "RULE_FALLBACK".equals(a.get("prediction_mode")) ? "Rule Engine" : null);
        out.put("readingAt", map.time(readAt));
        out.put("readingAtIso", Mappers.iso(readAt));
        out.put("dataQuality", a.get("quality_status"));
        out.put("readings", readings);
        out.put("riskFactors", Mappers.causeFactors(factors));
        out.put("ruleHits", ruleHits);
        out.put("hitCount", a.get("hit_count"));
        return out;
    }

    /**
     * origin = ai viết nội dung hiển thị: LLM (mô hình soạn, đã qua Guard), TEMPLATE (checklist chuẩn), SYSTEM (câu cố
     * định của hệ thống) — lấy từ brief_items.origin — hoặc HANDBOOK (khối an toàn, nguyên văn sổ tay).
     */
    private static Map<String, Object> rec(String id, String title, String body, String referenceId, String kind, String origin) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("title", title);
        m.put("body", body);
        m.put("referenceId", referenceId);
        m.put("kind", kind);
        m.put("origin", origin);
        return m;
    }

    public Map<String, Object> request(Map<String, Object> alert, CurrentUser user, UUID trace) {
        if (!"FAILURE_RISK".equals(alert.get("kind"))) {
            throw ApiException.unprocessable("Chỉ cảnh báo nguy cơ hỏng mới có Maintenance Brief.");
        }
        Long id;
        try {
            id = tx.execute(s -> {
                // Trigger V003 ghi event outbox; unique index chặn job thứ hai đang chạy (-> 409).
                Long bid = jdbc.queryForObject("INSERT INTO briefs (alert_id, requested_by) VALUES (?, ?) RETURNING id",
                        Long.class, alert.get("id"), user.id());
                events.audit(user.id(), "brief.request", "brief", bid, trace, Map.of("alert", alert.get("code")));
                return bid;
            });
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict(IN_FLIGHT_MESSAGE);
        }
        return Map.of("briefId", id, "status", "PENDING");
    }

    /**
     * Nút "Tạo lại hướng dẫn" của KTV: chỉ khi tạo lại có thể cho kết quả khác. READY trúng cache nên ra đúng nội dung
     * cũ; INSUFFICIENT_EVIDENCE thì truy xuất cho cùng độ phủ (cùng KB). Cùng điều kiện với "canRegenerate" của payload.
     */
    public Map<String, Object> regenerate(Map<String, Object> alert, CurrentUser user, UUID trace) {
        String blocker = regenerateBlocker(latest(alert.get("id")), newest(alert.get("id")));
        if (blocker != null) {
            throw ApiException.conflict(blocker);
        }
        return request(alert, user, trace);
    }

    private static final String IN_FLIGHT_MESSAGE = "Hướng dẫn cho cảnh báo này đang được soạn. Chờ xong rồi thử lại.";

    /** null = được tạo lại; ngược lại là lý do không được (hiển thị cho người dùng). */
    static String regenerateBlocker(Map<String, Object> shown, Map<String, Object> newest) {
        if (newest != null && List.of("PENDING", "GENERATING").contains(newest.get("status"))) {
            return IN_FLIGHT_MESSAGE;
        }
        String status = shown == null ? "NONE" : (String) shown.get("status");
        return switch (status) {
            case "NONE", "ERROR", "FALLBACK" -> null;
            case "READY" -> "Hướng dẫn hiện tại do AI soạn và đã qua kiểm tra; tạo lại sẽ cho cùng nội dung.";
            case "INSUFFICIENT_EVIDENCE" -> "Sổ tay chưa đủ bằng chứng cho cảnh báo này; tạo lại sẽ cho cùng kết quả.";
            default -> IN_FLIGHT_MESSAGE;
        };
    }

    private Map<String, Object> newest(Object alertId) {
        return rows.one("SELECT id, status, error_message FROM briefs WHERE alert_id = ? ORDER BY requested_at DESC, id DESC LIMIT 1",
                alertId);
    }

    public record Feedback(String recommendationId, String decision, String note) {}

    private static boolean isKnown(String rid, java.util.Set<Long> items, java.util.Set<Long> safety) {
        try {
            if (rid.startsWith("item-")) {
                return items.contains(Long.parseLong(rid.substring(5)));
            }
            if (rid.startsWith("safety-")) {
                return safety.contains(Long.parseLong(rid.substring(7)));
            }
        } catch (NumberFormatException e) {
            return false;
        }
        return false;
    }

    public int feedback(Map<String, Object> workOrder, List<Feedback> items, CurrentUser user, UUID trace) {
        Map<String, Object> b = workOrder.get("alert_id") == null ? null : latest(workOrder.get("alert_id"));
        if (b == null || b.get("content_id") == null) {
            throw ApiException.conflict("Công việc chưa có hướng dẫn bảo trì để phản hồi.");
        }
        java.util.Set<Long> validItems = new java.util.HashSet<>(jdbc.queryForList(
                "SELECT id FROM brief_items WHERE content_id = ? AND guardrail_verdict = 'ACCEPTED'", Long.class, b.get("content_id")));
        java.util.Set<Long> validSafety = new java.util.HashSet<>(jdbc.queryForList(
                "SELECT chunk_id FROM brief_safety_chunks WHERE content_id = ?", Long.class, b.get("content_id")));
        List<String> unknown = items.stream().map(Feedback::recommendationId).filter(rid -> !isKnown(rid, validItems, validSafety)).toList();
        if (!unknown.isEmpty()) {
            throw ApiException.unprocessable("Khuyến nghị không thuộc hướng dẫn của công việc này: " + String.join(", ", unknown));
        }
        Integer saved = tx.execute(s -> {
            int n = 0;
            for (Feedback f : items) {
                String rid = f.recommendationId();
                if (rid == null || !rid.startsWith("item-")) {
                    continue; // khối an toàn là nội dung cố định, không nhận phản hồi
                }
                long itemId;
                try {
                    itemId = Long.parseLong(rid.substring(5));
                } catch (NumberFormatException e) {
                    throw ApiException.unprocessable("recommendationId không hợp lệ: " + rid);
                }
                String decision = f.decision() == null ? null : switch (f.decision()) {
                    case "accepted" -> "ACCEPTED";
                    case "rejected" -> "REJECTED";
                    default -> throw ApiException.unprocessable("decision phải là accepted, rejected hoặc null.");
                };
                String note = f.note() == null || f.note().isBlank() ? null : f.note().trim();
                if (decision == null && note == null) {
                    continue;
                }
                jdbc.update("""
                        INSERT INTO brief_feedback (brief_id, content_id, brief_item_id, user_id, decision, note)
                        VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT (brief_id, brief_item_id, user_id)
                        DO UPDATE SET decision = EXCLUDED.decision, note = EXCLUDED.note, submitted_at = now()""",
                        b.get("id"), b.get("content_id"), itemId, user.id(), decision, note);
                n++;
            }
            events.audit(user.id(), "brief.feedback", "brief", b.get("id"), trace,
                    Map.of("items", n, "work_order", workOrder.get("code")));
            return n;
        });
        return saved == null ? 0 : saved;
    }
}
