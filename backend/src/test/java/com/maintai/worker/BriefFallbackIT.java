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
 */
class BriefFallbackIT extends IntegrationTestBase {
    private static final String WORKER_USER = "maintai_worker_login";

    private static OutboxWorker worker(boolean copilotEnabled) throws Exception {
        DriverManagerDataSource ds = new DriverManagerDataSource(MaintaiDatabase.jdbcUrl(), WORKER_USER,
                MaintaiDatabase.WORKER_PASSWORD);
        return new OutboxWorker(new JdbcTemplate(ds), new TransactionTemplate(new DataSourceTransactionManager(ds)), JSON,
                TestProps.defaults().copilotEnabled(copilotEnabled).build(), MaintaiDatabase.jdbcUrl(), WORKER_USER,
                MaintaiDatabase.WORKER_PASSWORD);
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

    private static void setEvidenceThreshold(String value) throws Exception {
        try (Connection c = MaintaiDatabase.superuser(); PreparedStatement st = c.prepareStatement(
                "UPDATE kb_versions SET evidence_threshold = ?::double precision WHERE status = 'active'")) {
            st.setString(1, value);
            st.executeUpdate();
        }
    }

    private JsonNode brief(String alertCode) throws Exception {
        return body(perform(as(get("/api/alerts/" + alertCode + "/brief"), supervisorToken())));
    }

    @Test
    void insufficientEvidenceNotifiesAndSwitchesToStandardChecklist() throws Exception {
        String alert = openHdfAlert(freeMachine());
        String original = scalar("SELECT evidence_threshold FROM kb_versions WHERE status = 'active'");
        setEvidenceThreshold("0.99"); // không đoạn nào phủ được 99 % thuật ngữ của truy vấn
        try {
            processBriefOf(worker(true), alert);
        } finally {
            setEvidenceThreshold(original);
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
        String original = scalar("SELECT evidence_threshold FROM kb_versions WHERE status = 'active'");
        setEvidenceThreshold("0.99");
        try {
            processBriefOf(worker(true), alert);
        } finally {
            setEvidenceThreshold(original);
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
}
