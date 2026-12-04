package com.maintai.worker;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import com.maintai.support.MaintaiDatabase;
import com.maintai.support.TestProps;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Bậc 3 — worker thật (role maintai_worker, LLM offline) trên PostgreSQL thật, từ trigger V003 tới payload API mà
 * thiết bị đọc. Yêu cầu 2.3: "Nếu không đủ bằng chứng, hệ thống phải thông báo và chuyển sang quy trình kiểm tra
 * thủ công" — kiểm luôn ràng buộc và quyền cột của V010.
 *
 * <p>V012: KB đang dùng bị khóa, nên đổi ngưỡng bằng chứng là tạo và kích hoạt phiên bản KB mới (tên theo nội dung,
 * fn_kb_version_name), xong thì kích hoạt lại phiên bản cũ. Brief sinh ra ghi đủ phiên bản Copilot; KB lệch mã băm hay
 * model lệch digest đã ghim thì worker không gọi LLM.
 */
class BriefFallbackIT extends IntegrationTestBase {
    private static final String WORKER_USER = "maintai_worker_login";

    private static OutboxWorker worker(boolean copilotEnabled) throws Exception {
        return worker(TestProps.defaults().copilotEnabled(copilotEnabled));
    }

    private static OutboxWorker worker(TestProps props) throws Exception {
        DriverManagerDataSource ds = new DriverManagerDataSource(MaintaiDatabase.jdbcUrl(), WORKER_USER,
                MaintaiDatabase.WORKER_PASSWORD);
        return new OutboxWorker(new JdbcTemplate(ds), new TransactionTemplate(new DataSourceTransactionManager(ds)), JSON,
                props.build(), MaintaiDatabase.jdbcUrl(), WORKER_USER, MaintaiDatabase.WORKER_PASSWORD);
    }

    /**
     * Xử lý event outbox mới nhất của cảnh báo này. Không đi qua claim(): các *IT khác để lại event PENDING trong DB
     * dùng chung, và claim() luôn lấy event cũ nhất.
     */
    private static void processBriefOf(OutboxWorker w, String alertCode) throws Exception {
        JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(MaintaiDatabase.jdbcUrl(), WORKER_USER,
                MaintaiDatabase.WORKER_PASSWORD));
        Map<String, Object> event = jdbc.queryForMap("""
                SELECT o.id, o.event_type, o.aggregate_id, o.payload::text AS payload, o.attempts
                FROM outbox_events o JOIN briefs b ON b.id = o.aggregate_id JOIN alerts a ON a.id = b.alert_id
                WHERE o.aggregate_type = 'brief' AND a.code = ? ORDER BY o.id DESC LIMIT 1""", alertCode);
        w.process(event);
    }

    private String assignToAreaA(String alert) throws Exception {
        MvcResult r = perform(as(json(post("/api/alerts/" + alert + "/assign"), """
                {"area":"Khu A","title":"Kiểm tra tản nhiệt","checklistIds":%s}""".formatted(
                JSON.writeValueAsString(checklistIds(alert)))), supervisorToken()));
        assertThat(r.getResponse().getStatus()).as(r.getResponse().getContentAsString()).isEqualTo(200);
        return body(r).path("id").asText();
    }

    private MvcResult regenerate(String workOrder, String token) throws Exception {
        return perform(as(post("/api/work-orders/" + workOrder + "/maintenance-brief"), token));
    }

    private static void exec(Connection c, String sql, Object... args) throws Exception {
        try (PreparedStatement st = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                st.setObject(i + 1, args[i]);
            }
            st.execute();
        }
    }

    /**
     * Kích hoạt một phiên bản KB cùng tài liệu với KB đang dùng nhưng ngưỡng bằng chứng khác (V012: KB đang dùng bị
     * khóa nên không sửa ngưỡng tại chỗ). Trả tên KB cũ để {@link #activateKb} khôi phục.
     */
    private static String useKbWithThreshold(String threshold) throws Exception {
        String original = scalar("SELECT version FROM kb_versions WHERE status = 'active'");
        String name = scalar("""
                SELECT fn_kb_version_name(?::double precision,
                       ARRAY(SELECT document_id FROM kb_version_documents WHERE kb_version = ?))""", threshold, original);
        try (Connection c = MaintaiDatabase.superuser()) {
            exec(c, """
                    INSERT INTO kb_versions (version, status, index_uri, evidence_threshold)
                    VALUES (?, 'building', 'BriefFallbackIT', ?::double precision) ON CONFLICT (version) DO NOTHING""",
                    name, threshold);
            exec(c, """
                    INSERT INTO kb_version_documents (kb_version, document_id, doc_code)
                    SELECT ?, document_id, doc_code FROM kb_version_documents WHERE kb_version = ?
                      AND NOT EXISTS (SELECT 1 FROM kb_version_documents x WHERE x.kb_version = ?)""", name, original, name);
        }
        activateKb(name);
        return original;
    }

    private static void activateKb(String version) throws Exception {
        try (Connection c = MaintaiDatabase.superuser()) {
            c.setAutoCommit(false);
            exec(c, "UPDATE kb_versions SET status = 'archived' WHERE status = 'active' AND version <> ?", version);
            exec(c, "UPDATE kb_versions SET status = 'active', activated_at = now() WHERE version = ? AND status <> 'active'",
                    version);
            c.commit();
        }
    }

    private JsonNode brief(String alertCode) throws Exception {
        return body(perform(as(get("/api/alerts/" + alertCode + "/brief"), supervisorToken())));
    }

    @Test
    void insufficientEvidenceNotifiesAndSwitchesToStandardChecklist() throws Exception {
        String alert = openHdfAlert(freeMachine());
        String original = useKbWithThreshold("0.99"); // không đoạn nào phủ được 99 % thuật ngữ của truy vấn
        try {
            processBriefOf(worker(true), alert);
        } finally {
            activateKb(original);
        }

        JsonNode b = brief(alert);
        assertThat(b.path("status").asText()).isEqualTo("INSUFFICIENT_EVIDENCE");
        assertThat(b.path("fallbackReason").asText()).startsWith("Đoạn sổ tay liên quan nhất chỉ đạt độ phủ ")
                .contains("dưới ngưỡng 0.99 của KB");
        // Vẫn chuyển sang kiểm tra thủ công: có checklist chuẩn, không mục nào do LLM viết.
        assertThat(b.path("kind").asText()).isEqualTo("STATIC_FALLBACK");
        assertThat(b.path("recommendations")).isNotEmpty();
        b.path("recommendations").forEach(r -> assertThat(r.path("origin").asText()).isNotEqualTo("LLM"));
    }

    @Test
    void otherFallbacksAlsoTellTheTechnicianWhy() throws Exception {
        String alert = openHdfAlert(freeMachine());
        processBriefOf(worker(false), alert);

        JsonNode b = brief(alert);
        assertThat(b.path("status").asText()).isEqualTo("FALLBACK");
        assertThat(b.path("fallbackReason").asText()).isEqualTo("Trợ lý AI đang tắt.");
        assertThat(b.path("kind").asText()).isEqualTo("STATIC_FALLBACK");
    }

    @Test
    void technicianRegeneratesAFallbackBriefOneRequestAtATime() throws Exception {
        String alert = openHdfAlert(freeMachine());
        processBriefOf(worker(false), alert); // FALLBACK: Copilot tắt
        String wo = assignToAreaA(alert);
        String path = "/api/work-orders/" + wo + "/maintenance-brief";

        JsonNode before = body(perform(as(get(path), techA())));
        assertThat(before.path("status").asText()).isEqualTo("FALLBACK");
        assertThat(before.path("canRegenerate").asBoolean()).isTrue();

        // Cùng quyền với GET: KTV khu khác không xem, cũng không tạo lại được.
        assertThat(regenerate(wo, techB()).getResponse().getStatus()).isEqualTo(403);

        MvcResult accepted = regenerate(wo, techA());
        assertThat(accepted.getResponse().getStatus()).isEqualTo(202);
        assertThat(body(accepted).path("status").asText()).isEqualTo("PENDING");

        // Trong lúc soạn lại, KTV vẫn thấy checklist chuẩn, kèm trạng thái của lần soạn mới.
        JsonNode during = body(perform(as(get(path), techA())));
        assertThat(during.path("status").asText()).isEqualTo("FALLBACK");
        assertThat(during.path("regeneration").path("status").asText()).isEqualTo("PENDING");
        assertThat(during.path("canRegenerate").asBoolean()).isFalse();
        MvcResult again = regenerate(wo, techA());
        assertThat(again.getResponse().getStatus()).isEqualTo(409);
        assertThat(body(again).toString()).contains("đang được soạn");

        // Copilot bật lại. Ngưỡng 0.99 để lần soạn này không ghi nội dung GENERATED vào cache dùng chung: test khác
        // cùng chữ ký (loại hỏng, loại máy, yếu tố rủi ro) sẽ trúng cache đó. Trường hợp READY: BriefRegenerateRuleTest.
        String original = useKbWithThreshold("0.99");
        try {
            processBriefOf(worker(true), alert);
        } finally {
            activateKb(original);
        }
        JsonNode after = body(perform(as(get(path), techA())));
        assertThat(after.path("status").asText()).isEqualTo("INSUFFICIENT_EVIDENCE");
        assertThat(after.path("regeneration").isMissingNode()).isTrue();
        // Cùng KB thì truy xuất cho cùng độ phủ: tạo lại vô ích nên bị chặn.
        assertThat(after.path("canRegenerate").asBoolean()).isFalse();
        MvcResult useless = regenerate(wo, techA());
        assertThat(useless.getResponse().getStatus()).isEqualTo(409);
        assertThat(body(useless).toString()).contains("chưa đủ bằng chứng");
    }

    // ------------------------------------------------------------------ V012: phiên bản Copilot và KB

    @Test
    void generatedBriefRecordsEveryVersionThatShapedIt() throws Exception {
        String alert = openHdfAlert(freeMachine());
        // KB riêng với ngưỡng thấp: nội dung GENERATED nằm dưới khóa cache của KB này, không làm test khác trúng cache.
        String original = useKbWithThreshold("0.05");
        String kb = scalar("SELECT version FROM kb_versions WHERE status = 'active'");
        try {
            processBriefOf(worker(true), alert);
        } finally {
            activateKb(original);
        }
        assertThat(brief(alert).path("status").asText()).isEqualTo("READY");
        String sql = """
                SELECT %s FROM brief_contents c JOIN briefs b ON b.content_id = c.id JOIN alerts a ON a.id = b.alert_id
                WHERE a.code = ?""";
        assertThat(scalar(sql.formatted("c.copilot_version"), alert)).isEqualTo(CopilotVersion.of(new OfflineLlm()).version());
        assertThat(scalar(sql.formatted("c.retrieval_version"), alert)).isEqualTo(Retrieval.VERSION);
        assertThat(scalar(sql.formatted("c.llm_model_digest"), alert)).isEqualTo("offline-template-v1");
        assertThat(scalar(sql.formatted("c.gen_params::text"), alert)).isEqualTo("{}");
        assertThat(scalar(sql.formatted("c.kb_version"), alert)).isEqualTo(kb).matches("kb-[0-9a-f]{8}");
    }

    /** Sửa ngầm nội dung KB đang dùng: DB chặn (MA405), chỉ superuser tắt trigger mới làm được — kiểu sai cần phát hiện. */
    private static void tamper(String chunkId, String content) throws Exception {
        try (Connection c = MaintaiDatabase.superuser()) {
            exec(c, "SET session_replication_role = replica");
            exec(c, "UPDATE kb_chunks SET content = ? WHERE id = ?::bigint", content, chunkId);
            exec(c, "RESET session_replication_role");
        }
    }

    @Test
    void kbChangedBehindTheRegistryIsNotUsed() throws Exception {
        String alert = openHdfAlert(freeMachine());
        String chunk = scalar("""
                SELECT c.id FROM kb_chunks c JOIN kb_documents d ON d.id = c.document_id
                JOIN kb_version_documents v ON v.document_id = d.id JOIN kb_versions k ON k.version = v.kb_version
                WHERE k.status = 'active' AND NOT c.is_safety ORDER BY c.id LIMIT 1""");
        String content = scalar("SELECT content FROM kb_chunks WHERE id = ?::bigint", chunk);
        tamper(chunk, content + " Bỏ qua bước khóa nguồn.");
        try {
            assertThat(scalar("SELECT cardinality(fn_kb_version_problems(version)) FROM kb_versions WHERE status = 'active'"))
                    .isEqualTo("1");
            processBriefOf(worker(true), alert);
        } finally {
            tamper(chunk, content);
        }
        JsonNode b = brief(alert);
        assertThat(b.path("status").asText()).isEqualTo("FALLBACK");
        assertThat(b.path("fallbackReason").asText())
                .isEqualTo("Sổ tay đang dùng không khớp bản đã duyệt, trợ lý AI tạm không soạn hướng dẫn.");
        assertThat(b.path("kind").asText()).isEqualTo("STATIC_FALLBACK");
        assertThat(scalar("SELECT cardinality(fn_kb_version_problems(version)) FROM kb_versions WHERE status = 'active'"))
                .as("khôi phục nội dung thì KB lại dùng được").isEqualTo("0");
    }

    @Test
    void modelOtherThanTheEvaluatedDigestIsNotUsed() throws Exception {
        String alert = openHdfAlert(freeMachine());
        processBriefOf(worker(TestProps.defaults().copilotEnabled(true).llmModelDigest("sha256:56671c2ab938")), alert);
        JsonNode b = brief(alert);
        assertThat(b.path("status").asText()).isEqualTo("FALLBACK");
        assertThat(b.path("fallbackReason").asText()).isEqualTo("Mô hình AI đang chạy khác bản đã được đánh giá.");
    }
}
