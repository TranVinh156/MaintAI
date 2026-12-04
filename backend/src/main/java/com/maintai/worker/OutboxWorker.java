package com.maintai.worker;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.config.AppProperties;
import jakarta.annotation.PreDestroy;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.postgresql.PGConnection;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Worker &amp; RAG — xử lý Outbox (bước 11–15 của kiến trúc).
 * <pre>
 *  (11)    đọc yêu cầu từ outbox_events (FOR UPDATE SKIP LOCKED: chạy nhiều worker vẫn an toàn) + input check
 *  (12)    tìm đoạn sổ tay liên quan trong DB ({@link Retrieval})
 *  (13)    gửi cảnh báo + đoạn sổ tay tới LLM ({@link Llm})
 *  (14–15) Guard kiểm tra và lưu checklist đạt yêu cầu ({@link Guard})
 * </pre>
 * Chạy bằng vai trò DB maintai_worker: không ghi được alerts/alert_events, không đọc users. Event lỗi được thử lại có
 * backoff; quá OUTBOX_MAX_ATTEMPTS thì DEAD và brief chuyển ERROR để người dùng bấm tạo lại.
 */
@Component
@Profile("worker")
public class OutboxWorker {
    private static final Logger log = LoggerFactory.getLogger(OutboxWorker.class);

    static class InputRejected extends Exception {
        InputRejected(String message) {
            super(message);
        }
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final ObjectMapper json;
    private final AppProperties.Worker cfg;
    private final AppProperties.Llm llmCfg;
    private final Llm llm;
    private final String workerId;
    private final String url;
    private final String user;
    private final String password;
    private final ExecutorService llmPool = Executors.newVirtualThreadPerTaskExecutor();
    private volatile boolean running = true;
    private volatile String digestMismatchLogged;
    private volatile String kbMismatchLogged;
    private Thread loop;

    public OutboxWorker(JdbcTemplate jdbc, TransactionTemplate tx, ObjectMapper json, AppProperties props,
                        @Value("${spring.datasource.url}") String url, @Value("${spring.datasource.username}") String user,
                        @Value("${spring.datasource.password}") String password) throws Exception {
        this.jdbc = jdbc;
        this.tx = tx;
        this.json = json;
        this.cfg = props.worker();
        this.llmCfg = props.llm();
        this.llm = switch (llmCfg.provider()) {
            case "offline" -> new OfflineLlm();
            case "anthropic" -> new AnthropicLlm(llmCfg.model(), llmCfg.timeoutSeconds());
            case "openai_compat" -> new OpenAiCompatLlm(llmCfg.baseUrl(), llmCfg.localModel(), llmCfg.apiKey(),
                    llmCfg.timeoutSeconds(), llmCfg.reasoningEffort());
            default -> throw new IllegalArgumentException("LLM_PROVIDER không hỗ trợ: " + llmCfg.provider());
        };
        this.workerId = InetAddress.getLocalHost().getHostName() + "-" + ProcessHandle.current().pid();
        this.url = url;
        this.user = user;
        this.password = password;
    }

    @EventListener(ApplicationReadyEvent.class)
    void start() {
        CopilotVersion v = CopilotVersion.of(llm);
        log.info("Worker {} khởi động, LLM={}:{} digest={}, copilot={} ({}), {}, {}", workerId, llm.provider(), llm.model(),
                v.digest(), v.version(), cfg.copilotEnabled() ? "bật" : "tắt", Retrieval.VERSION,
                CopilotEvals.passed(v.version()) ? "đã đánh giá đạt" : "CHƯA có kết quả đánh giá đạt (llm-eval/results)");
        if (!digestAllowed(v.digest())) {
            log.error("LLM_MODEL_DIGEST={} nhưng model đang trả lời có digest {}: không gọi LLM, hiển thị checklist chuẩn",
                    llmCfg.modelDigest(), v.digest());
        }
        loop = Thread.ofPlatform().name("outbox-worker").start(this::run);
    }

    @PreDestroy
    void stop() throws InterruptedException {
        running = false;
        if (loop != null) {
            loop.join(10_000);
        }
        llmPool.shutdownNow();
    }

    private void run() {
        while (running) {
            try (Connection listen = DriverManager.getConnection(url, user, password)) {
                try (Statement st = listen.createStatement()) {
                    st.execute("LISTEN maintai_outbox");
                }
                PGConnection pg = listen.unwrap(PGConnection.class);
                while (running) {
                    while (running && runOnce()) {
                        // xử lý hết hàng đợi
                    }
                    // Ngủ tới khi có NOTIFY hoặc hết chu kỳ (vẫn quét định kỳ phòng mất notify).
                    pg.getNotifications(cfg.pollSeconds() * 1000);
                }
            } catch (Exception e) {
                if (running) {
                    log.warn("Mất kết nối DB, thử lại sau 3 s: {}", e.getMessage());
                    sleep(3000);
                }
            }
        }
        log.info("Worker dừng.");
    }

    /** @return true nếu đã xử lý một event. */
    boolean runOnce() {
        Map<String, Object> event = claim();
        if (event == null) {
            return false;
        }
        long id = ((Number) event.get("id")).longValue();
        int attempts = ((Number) event.get("attempts")).intValue();
        try {
            String result = process(event);
            finish(id, "DONE", null, null);
            log.info("outbox #{} brief #{}: {}", id, event.get("aggregate_id"), result);
        } catch (InputRejected e) {
            log.warn("outbox #{} bị từ chối ở input check: {}", id, e.getMessage());
            finish(id, "DEAD", "input check: " + e.getMessage(), null);
            markBriefError(event, "Yêu cầu không hợp lệ: " + e.getMessage());
        } catch (Exception e) {
            log.error("outbox #{} lỗi (lần {})", id, attempts, e);
            String msg = truncate(String.valueOf(e.getMessage()), 500);
            if (attempts >= cfg.maxAttempts()) {
                finish(id, "DEAD", msg, null);
                markBriefError(event, "Không tạo được hướng dẫn sau nhiều lần thử. Hãy bấm tạo lại.");
            } else {
                jdbc.update("UPDATE briefs SET status = 'PENDING', started_at = NULL WHERE id = ? AND status = 'GENERATING'",
                        event.get("aggregate_id"));
                finish(id, "PENDING", msg, 10 * (1 << (attempts - 1)));
            }
        }
        return true;
    }

    private Map<String, Object> claim() {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                UPDATE outbox_events o
                SET status = 'PROCESSING', locked_at = now(), locked_by = ?, attempts = o.attempts + 1
                WHERE o.id = (
                  SELECT id FROM outbox_events
                  WHERE (status = 'PENDING' AND available_at <= now())
                     OR (status = 'PROCESSING' AND locked_at < now() - make_interval(secs => ?))
                  ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
                RETURNING o.id, o.event_type, o.aggregate_id, o.payload::text AS payload, o.attempts""",
                workerId, cfg.lockTimeoutSeconds());
        return rows.isEmpty() ? null : rows.get(0);
    }

    private void finish(long id, String status, String error, Integer retryInSeconds) {
        if (retryInSeconds != null) {
            jdbc.update("""
                    UPDATE outbox_events SET status = 'PENDING', locked_at = NULL, locked_by = NULL,
                        available_at = now() + make_interval(secs => ?), last_error = ? WHERE id = ?""", retryInSeconds, error, id);
        } else {
            jdbc.update("""
                    UPDATE outbox_events SET status = ?, processed_at = now(), last_error = ?, locked_at = NULL, locked_by = NULL
                    WHERE id = ?""", status, error, id);
        }
    }

    private void markBriefError(Map<String, Object> event, String message) {
        jdbc.update("""
                UPDATE briefs SET status = 'ERROR', completed_at = now(), error_message = ?, content_id = NULL
                WHERE id = ? AND status IN ('PENDING', 'GENERATING')""", truncate(message, 500), event.get("aggregate_id"));
    }

    // ------------------------------------------------------------------ input check + ngữ cảnh
    Llm.Context loadContext(Map<String, Object> event) throws Exception {
        if (!"brief.requested".equals(event.get("event_type"))) {
            throw new InputRejected("event_type lạ: " + event.get("event_type"));
        }
        JsonNode p = json.readTree((String) event.get("payload"));
        if (!p.path("brief_id").isIntegralNumber() || !p.path("alert_id").isIntegralNumber()) {
            throw new InputRejected("payload thiếu brief_id/alert_id kiểu số");
        }
        long briefId = p.get("brief_id").asLong();
        long alertId = p.get("alert_id").asLong();
        if (briefId != ((Number) event.get("aggregate_id")).longValue()) {
            throw new InputRejected("payload.brief_id không khớp aggregate_id");
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT b.alert_id, a.kind, a.failure_type_code, a.trigger_reading_id, m.code AS machine_code,
                       m.machine_type_code, ft.name_vi AS failure_type_name
                FROM briefs b JOIN alerts a ON a.id = b.alert_id JOIN machines m ON m.id = a.machine_id
                LEFT JOIN failure_types ft ON ft.code = a.failure_type_code
                WHERE b.id = ?""", briefId);
        if (rows.isEmpty()) {
            throw new InputRejected("brief " + briefId + " không tồn tại");
        }
        Map<String, Object> c = rows.get(0);
        if (((Number) c.get("alert_id")).longValue() != alertId) {
            throw new InputRejected("brief không thuộc cảnh báo trong payload");
        }
        if (!"FAILURE_RISK".equals(c.get("kind"))) {
            throw new InputRejected("cảnh báo loại " + c.get("kind") + " không cần brief");
        }
        List<String> causes = jdbc.queryForList("""
                SELECT fd.label_vi FROM predictions p
                JOIN prediction_explanations e ON e.prediction_id = p.id
                JOIN feature_definitions fd ON fd.name = e.feature_name
                WHERE p.reading_id = ? AND p.purpose = 'SERVING' ORDER BY e.rank""", String.class, c.get("trigger_reading_id"));
        return new Llm.Context(briefId, alertId, (String) c.get("machine_code"), String.valueOf(c.get("machine_type_code")),
                (String) c.get("failure_type_code"), (String) c.get("failure_type_name"), causes);
    }

    // ------------------------------------------------------------------ xử lý một event
    String process(Map<String, Object> event) throws Exception {
        Llm.Context ctx = loadContext(event);
        String briefStatus = jdbc.queryForObject("SELECT status FROM briefs WHERE id = ?", String.class, ctx.briefId());
        if (List.of("READY", "FALLBACK", "INSUFFICIENT_EVIDENCE", "ERROR").contains(briefStatus)) {
            return "đã xử lý trước đó";
        }
        // Brief GENERATING hiển thị ngay cho người dùng.
        jdbc.update("UPDATE briefs SET status = 'GENERATING', started_at = now(), attempt_count = attempt_count + 1 WHERE id = ?",
                ctx.briefId());

        Map<String, Object> kb = jdbc.queryForMap("SELECT version, evidence_threshold FROM kb_versions WHERE status = 'active'");
        String kbVersion = (String) kb.get("version");
        double threshold = ((Number) kb.get("evidence_threshold")).doubleValue();
        // V012: nội dung KB trong DB phải khớp mã băm đã duyệt và tên kb-<8 hex>; lệch thì không dùng cache, không gọi LLM.
        List<String> kbProblems = jdbc.queryForList("SELECT unnest(fn_kb_version_problems(?))", String.class, kbVersion);
        List<Retrieval.Chunk> chunks = jdbc.query("""
                SELECT c.id, c.document_id, c.heading, c.content, d.doc_code, c.section_code
                FROM kb_version_documents v JOIN kb_documents d ON d.id = v.document_id
                JOIN kb_chunks c ON c.document_id = d.id
                WHERE v.kb_version = ? AND NOT c.is_safety
                  AND (NOT EXISTS (SELECT 1 FROM kb_document_machine_types t WHERE t.document_id = d.id)
                       OR EXISTS (SELECT 1 FROM kb_document_machine_types t WHERE t.document_id = d.id AND t.machine_type_code = ?))""",
                (rs, i) -> new Retrieval.Chunk(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getString(6)), kbVersion, ctx.machineType());
        List<BriefStore.Safety> safety = jdbc.query("""
                SELECT DISTINCT ON (r.ordinal) r.ordinal, c.id AS chunk_id, c.document_id
                FROM safety_block_rules r
                JOIN kb_documents d ON d.doc_code = r.doc_code
                JOIN kb_version_documents v ON v.document_id = d.id AND v.kb_version = ?
                JOIN kb_chunks c ON c.document_id = d.id AND c.section_code = r.section_code AND c.is_safety
                WHERE r.alert_kind = 'FAILURE_RISK' AND (r.failure_type_code IS NULL OR r.failure_type_code = ?)
                ORDER BY r.ordinal, (r.failure_type_code IS NULL)""",
                (rs, i) -> new BriefStore.Safety(rs.getLong("document_id"), rs.getLong("chunk_id")), kbVersion, ctx.failureType());

        List<Retrieval.Hit> hits = Retrieval.search(chunks, Retrieval.buildQuery(ctx.failureType(), ctx.causeLabels()),
                Retrieval.TOP_K);
        double evidence = hits.isEmpty() ? 0 : hits.get(0).coverage();
        // Khóa cache gồm mọi thứ quyết định nội dung: chữ ký cảnh báo, KB, cách truy xuất và CopilotVersion (prompt,
        // Guard, model, digest, tham số sinh). Đổi một thứ là nội dung cũ không được phục vụ lại.
        CopilotVersion copilot = CopilotVersion.of(llm);
        boolean digestOk = digestAllowed(copilot.digest());
        Map<String, Object> signature = new LinkedHashMap<>();
        signature.put("ft", ctx.failureType());
        signature.put("mt", ctx.machineType());
        signature.put("causes", ctx.causeLabels());
        signature.put("kb", kbVersion);
        signature.put("retrieval", Retrieval.VERSION);
        signature.put("copilot", copilot.version());
        String cacheKey = "gen:" + sha256(json.writeValueAsString(signature));

        List<Long> cached = digestOk && kbProblems.isEmpty()
                ? jdbc.queryForList("SELECT id FROM brief_contents WHERE cache_key = ?", Long.class, cacheKey) : List.of();
        Long contentId = cached.isEmpty() ? null : cached.get(0);
        String status = contentId != null ? "READY" : null;
        // Khi dùng checklist chuẩn: fallbackReason là chi tiết kỹ thuật (chỉ ghi log), notice là lý do viết cho KTV
        // (briefs.fallback_reason, V010) — không chứa thông điệp lỗi nội bộ của LLM.
        String fallbackStatus = "FALLBACK";
        String fallbackReason = null;
        String notice = null;

        if (contentId == null && !cfg.copilotEnabled()) {
            fallbackReason = "Copilot đang tắt (COPILOT_ENABLED=false); hiển thị checklist chuẩn.";
            notice = "Trợ lý AI đang tắt.";
        } else if (contentId == null && !kbProblems.isEmpty()) {
            fallbackReason = "KB " + kbVersion + " lệch bản đã duyệt (" + String.join("; ", kbProblems)
                    + "); hiển thị checklist chuẩn.";
            notice = "Sổ tay đang dùng không khớp bản đã duyệt, trợ lý AI tạm không soạn hướng dẫn.";
            if (!kbVersion.equals(kbMismatchLogged)) {
                kbMismatchLogged = kbVersion;
                log.error(fallbackReason);
            }
        } else if (contentId == null && !digestOk) {
            fallbackReason = "Model LLM có digest " + copilot.digest() + ", khác LLM_MODEL_DIGEST " + llmCfg.modelDigest()
                    + "; hiển thị checklist chuẩn.";
            notice = "Mô hình AI đang chạy khác bản đã được đánh giá.";
            if (!String.valueOf(copilot.digest()).equals(digestMismatchLogged)) {
                digestMismatchLogged = String.valueOf(copilot.digest());
                log.error(fallbackReason);
            }
        } else if (contentId == null && evidence < threshold) {
            // Yêu cầu 2.3: không đủ bằng chứng thì thông báo và chuyển sang kiểm tra thủ công (checklist chuẩn).
            fallbackStatus = "INSUFFICIENT_EVIDENCE";
            fallbackReason = String.format(Locale.ROOT,
                    "Sổ tay chưa có đoạn đủ liên quan (độ phủ %.2f < %.2f); hiển thị checklist chuẩn.", evidence, threshold);
            notice = String.format(Locale.ROOT, "Đoạn sổ tay liên quan nhất chỉ đạt độ phủ %.2f, dưới ngưỡng %.2f của KB %s.",
                    evidence, threshold, kbVersion);
        } else if (contentId == null) {
            long t0 = System.nanoTime();
            Future<Llm.Output> future = llmPool.submit(() -> llm.generate(ctx, hits));
            try {
                Llm.Output out = future.get(llmCfg.timeoutSeconds(), TimeUnit.SECONDS);
                Guard.Verdict verdict = Guard.check(out.brief(), hits, ctx);
                if (verdict.acceptedSteps() == 0) {
                    fallbackReason = "Guard loại toàn bộ bước do LLM sinh; hiển thị checklist chuẩn.";
                    notice = "Mọi bước do AI soạn đều không qua được bước kiểm tra nội dung.";
                } else {
                    int ms = (int) ((System.nanoTime() - t0) / 1_000_000);
                    String genParams = json.writeValueAsString(llm.params());
                    contentId = tx.execute(s -> BriefStore.saveGenerated(jdbc, cacheKey, kbVersion, copilot, Retrieval.VERSION,
                            genParams, out, verdict, hits, safety, ms));
                    status = "READY";
                }
            } catch (TimeoutException e) {
                future.cancel(true);
                fallbackReason = "LLM quá hạn " + llmCfg.timeoutSeconds() + " s; hiển thị checklist chuẩn.";
                notice = "Trợ lý AI không phản hồi trong " + llmCfg.timeoutSeconds() + " s.";
            } catch (java.util.concurrent.ExecutionException e) {
                fallbackReason = "LLM lỗi (" + e.getCause().getMessage() + "); hiển thị checklist chuẩn.";
                notice = "Trợ lý AI gặp lỗi khi soạn hướng dẫn.";
            } catch (DuplicateKeyException e) { // worker khác vừa sinh cùng cache_key
                contentId = jdbc.queryForObject("SELECT id FROM brief_contents WHERE cache_key = ?", Long.class, cacheKey);
                status = "READY";
            }
        }

        final Long generated = contentId;
        final String generatedStatus = status;
        final String fallbackAs = fallbackStatus;
        final String fallbackNotice = notice;
        String finalStatus = tx.execute(s -> {
            Long cid = generated;
            String st = generatedStatus;
            String reason = null;
            if (cid == null) {
                String name = ctx.failureTypeName() == null ? "chưa xác định" : ctx.failureTypeName().toLowerCase();
                List<String> checklist = jdbc.queryForList("""
                        SELECT i.label FROM checklist_template_items i
                        WHERE i.template_id = (SELECT id FROM checklist_templates WHERE retired_at IS NULL
                                                 AND (failure_type_code = ? OR code = 'CHK-GENERAL')
                                               ORDER BY (failure_type_code IS NOT DISTINCT FROM ?) DESC, id LIMIT 1)
                        ORDER BY i.ordinal""", String.class, ctx.failureType(), ctx.failureType());
                cid = BriefStore.saveStatic(jdbc,
                        "static:" + (ctx.failureType() == null ? "NONE" : ctx.failureType()) + "|" + kbVersion + "|" + Llm.PROMPT_VERSION,
                        kbVersion, "Checklist chuẩn cho nguy cơ " + name + ".", checklist,
                        "Hướng dẫn từ sổ tay chưa được tạo cho cảnh báo này; làm theo checklist chuẩn và quy định an toàn.", safety);
                st = fallbackAs;
                reason = fallbackNotice;
            }
            jdbc.update("""
                    UPDATE briefs SET status = ?, content_id = ?, completed_at = now(), error_message = NULL, fallback_reason = ?
                    WHERE id = ?""", st, cid, reason, ctx.briefId());
            return st;
        });
        return finalStatus + (fallbackReason == null ? "" : " — " + fallbackReason);
    }

    /** Chưa ghim digest thì chấp nhận mọi model; đã ghim thì model đang trả lời phải có đúng digest đó. */
    boolean digestAllowed(String actual) {
        String pinned = llmCfg.modelDigest() == null ? "" : llmCfg.modelDigest().trim().replaceFirst("^sha256:", "");
        return pinned.isEmpty() || pinned.equals(actual);
    }

    private static String sha256(String s) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    }

    private static String truncate(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
