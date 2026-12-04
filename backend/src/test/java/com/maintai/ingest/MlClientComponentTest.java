package com.maintai.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.support.StubHttpServer;
import com.maintai.support.TestProps;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

/**
 * Bậc 2 — component: MlClient nói chuyện HTTP thật với một ML server giả. Kiểm tra hợp đồng Backend ↔ ML
 * (ml/serve.py /predict) và mọi đường lỗi dẫn tới dự phòng bằng Rule Engine.
 */
@Tag("component")
class MlClientComponentTest {
    static final ObjectMapper JSON = new ObjectMapper();
    /**
     * Đủ rộng cho request đầu tiên trên runner CI chậm (khởi tạo HttpClient, JIT), vẫn ngắn hơn hẳn
     * độ trễ của slowModelTimesOut. 400 ms từng làm test đầu tiên của lớp hết giờ ngẫu nhiên.
     */
    static final long TIMEOUT_MS = 2_000;
    static StubHttpServer ml;
    MlClient client;

    static final String OK = """
            {"status":"OK","risk_score":0.82,"model_version":"rf-2026.11","contract_version":"maintai-contract-0000000c",
             "failure_type_scores":{"TWF":0.1,"HDF":0.7,"PWF":0.05},
             "explanations":[{"feature":"Torque [Nm]","value":60.0,"contribution":0.31}],
             "errors":[]}""";

    @BeforeAll
    static void start() throws Exception {
        ml = new StubHttpServer();
        // Làm nóng đường HTTP một lần để thời gian khởi động lạnh không rơi vào test nào.
        ml.respond(200, OK);
        new MlClient(TestProps.defaults().mlUrl(ml.url()).mlTimeoutMs(30_000).build(), JSON).predict(Map.of(), false);
    }

    @AfterAll
    static void stop() {
        ml.close();
    }

    @BeforeEach
    void setUp() {
        ml.reset();
        client = new MlClient(TestProps.defaults().mlUrl(ml.url()).mlTimeoutMs(TIMEOUT_MS).build(), JSON);
    }

    @Test
    void parsesPredictionContract() throws Exception {
        ml.respond(200, OK);
        MlClient.Result r = client.predict(Map.of("Type", "L", "Torque [Nm]", 60.0), true);
        assertThat(r.ok()).isTrue();
        assertThat(r.riskScore()).isEqualTo(0.82);
        assertThat(r.modelVersion()).isEqualTo("rf-2026.11");
        assertThat(r.contractVersion()).isEqualTo("maintai-contract-0000000c");
        assertThat(r.topFailureType()).isEqualTo("HDF");
        assertThat(r.explanations()).singleElement().satisfies(e -> {
            assertThat(e.feature()).isEqualTo("Torque [Nm]");
            assertThat(e.contribution()).isEqualTo(0.31);
        });
        assertThat(r.latencyMs()).isPositive();
    }

    @Test
    void sendsRecordAndExplainFlag() throws Exception {
        ml.respond(200, OK);
        client.predict(Map.of("Type", "M"), false);
        var sent = JSON.readTree(ml.bodies().get(0));
        assertThat(sent.path("record").path("Type").asText()).isEqualTo("M");
        assertThat(sent.path("explain").asBoolean(true)).isFalse();
    }

    @Test
    void nullRiskScoreStaysNull() throws Exception {
        ml.respond(200, """
                {"status":"REJECTED","risk_score":null,"model_version":"rf-2026.11","failure_type_scores":{},"errors":["OUT_OF_DOMAIN"]}""");
        MlClient.Result r = client.predict(Map.of(), false);
        assertThat(r.ok()).isFalse();
        assertThat(r.riskScore()).isNull();
        assertThat(r.errors()).containsExactly("OUT_OF_DOMAIN");
        assertThat(r.topFailureType()).isNull();
    }

    @Test
    void httpErrorIsUnavailable() {
        ml.respond(500, "{}");
        assertThatThrownBy(() -> client.predict(Map.of(), false))
                .isInstanceOf(MlClient.MlUnavailable.class).hasMessageContaining("500");
    }

    @Test
    void slowModelTimesOut() {
        ml.respond(200, OK).delay(TIMEOUT_MS * 3);
        assertThatThrownBy(() -> client.predict(Map.of(), false)).isInstanceOf(MlClient.MlUnavailable.class);
    }

    @Test
    void garbageBodyIsUnavailable() {
        ml.respond(200, "<html>nginx 502</html>");
        assertThatThrownBy(() -> client.predict(Map.of(), false)).isInstanceOf(MlClient.MlUnavailable.class);
    }

    @Test
    void connectionRefusedIsUnavailable() {
        MlClient dead = new MlClient(TestProps.defaults().mlUrl("http://127.0.0.1:1").build(), JSON);
        assertThatThrownBy(() -> dead.predict(Map.of(), false)).isInstanceOf(MlClient.MlUnavailable.class);
        assertThat(dead.health()).containsEntry("ok", false);
    }

    @Test
    void rulesModeNeverCallsModel() {
        MlClient rules = new MlClient(TestProps.defaults().mlUrl(ml.url()).inferenceMode("RULES").build(), JSON);
        assertThatThrownBy(() -> rules.predict(Map.of(), false)).isInstanceOf(MlClient.MlUnavailable.class);
        assertThat(ml.bodies()).isEmpty();
    }

    @Test
    void healthMergesModelInfo() {
        ml.respond(200, "{\"model_version\":\"rf-2026.11\"}");
        assertThat(client.health()).containsEntry("ok", true).containsEntry("model_version", "rf-2026.11");
    }
}
