package com.maintai.ops;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.security.CurrentUser;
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
    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;

    public BriefService(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
    }

    private Map<String, Object> latest(Object alertId) {
        return rows.one("""
                SELECT b.id, b.status, b.content_id, b.error_message, c.kind AS content_kind, c.summary,
                       c.llm_provider, c.llm_model, c.kb_version
                FROM briefs b LEFT JOIN brief_contents c ON c.id = b.content_id
                WHERE b.alert_id = ?
                ORDER BY (b.status IN ('READY', 'FALLBACK')) DESC, b.requested_at DESC, b.id DESC LIMIT 1""", alertId);
    }

    public Map<String, Object> forAlertId(Object alertId) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("recommendations", List.of());
        out.put("references", List.of());
        out.put("status", "NONE");
        if (alertId == null) {
            return out;
        }
        Map<String, Object> b = latest(alertId);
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
        Long id = tx.execute(s -> {
            // Trigger V003 ghi event outbox; unique index chặn job thứ hai đang chạy (-> 409).
            Long bid = jdbc.queryForObject("INSERT INTO briefs (alert_id, requested_by) VALUES (?, ?) RETURNING id",
                    Long.class, alert.get("id"), user.id());
            events.audit(user.id(), "brief.request", "brief", bid, trace, Map.of("alert", alert.get("code")));
            return bid;
        });
        return Map.of("briefId", id, "status", "PENDING");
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
