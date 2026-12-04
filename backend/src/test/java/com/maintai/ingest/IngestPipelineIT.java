package com.maintai.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

/**
 * Bậc 3 — integration: hot path UC12 từ HTTP tới DB thật — data contract, ML (giả) hoặc Rule Engine, policy đang
 * ACTIVE trong policy_versions, fn_alert_open, chống gửi trùng.
 */
class IngestPipelineIT extends IntegrationTestBase {

    static String activeModelVersion() throws Exception {
        return scalar("SELECT model_version FROM policy_versions WHERE status = 'active'");
    }

    static String mlResponse(double risk, String modelVersion) {
        return """
                {"status":"OK","risk_score":%s,"model_version":"%s","contract_version":"%s",
                 "failure_type_scores":{"TWF":0.8,"HDF":0.1},
                 "explanations":[{"feature":"Tool wear [min]","value":210,"contribution":0.4}],"errors":[]}"""
                .formatted(risk, modelVersion, DataContract.CONTRACT_VERSION);
    }

    @Test
    void mlDownHdfRuleStillOpensAlert() throws Exception {
        String machine = freeMachine();
        MvcResult r = ingest(machine, HDF_VALUES); // ML giả đang trả 503
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        JsonNode b = body(r);
        assertThat(b.at("/prediction/mode").asText()).isEqualTo("RULE_FALLBACK");
        assertThat(b.at("/prediction/errorCode").asText()).isEqualTo("ML_UNAVAILABLE");
        assertThat(b.at("/prediction/alertLevel").asText()).isEqualTo("INSPECT");
        assertThat(b.at("/alert/kind").asText()).isEqualTo("FAILURE_RISK");
        assertThat(scalar("SELECT source FROM alerts WHERE code = ?", b.at("/alert/id").asText())).isEqualTo("RULE");
    }

    @Test
    void mlHighRiskOpensModelAlertWithExplanations() throws Exception {
        String machine = freeMachine();
        ML.respond(200, mlResponse(0.97, activeModelVersion()));
        JsonNode b = body(ingest(machine, NORMAL_VALUES));
        assertThat(b.at("/prediction/mode").asText()).isEqualTo("ML");
        assertThat(b.at("/prediction/alertLevel").asText()).isEqualTo("INSPECT");
        String code = b.at("/alert/id").asText();
        assertThat(scalar("SELECT source FROM alerts WHERE code = ?", code)).isEqualTo("ML");
        assertThat(scalar("""
                SELECT count(*) FROM prediction_explanations e JOIN predictions p ON p.id = e.prediction_id
                WHERE p.reading_id = ?""", b.path("readingId").asLong())).isEqualTo("1");
        assertThat(ML.bodies()).hasSize(1);
    }

    @Test
    void mlLowRiskIsNormalAndOpensNothing() throws Exception {
        String machine = freeMachine();
        ML.respond(200, mlResponse(0.01, activeModelVersion()));
        JsonNode b = body(ingest(machine, NORMAL_VALUES));
        assertThat(b.at("/prediction/alertLevel").asText()).isEqualTo("NORMAL");
        assertThat(b.path("alert").isNull()).isTrue();
    }

    @Test
    void twfWindowWithModerateRiskIsWatchUnderActiveDecision() throws Exception { // V011
        String decision = scalar("SELECT version FROM decision_versions WHERE status = 'active'");
        assertThat(decision).as("seed đăng ký quyết định hybrid của gói đang dùng").isNotNull();
        String machine = freeMachine();
        ML.respond(200, mlResponse(0.25, activeModelVersion())); // dưới watch 0,312, trên cổng TWF 0,2
        JsonNode b = body(ingest(machine, """
                {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":210}"""));
        assertThat(b.at("/prediction/alertLevel").asText()).isEqualTo("WATCH");
        assertThat(b.at("/prediction/alertSource").asText()).isEqualTo("RULE_TWF");
        assertThat(b.at("/prediction/decisionVersion").asText()).isEqualTo(decision);
        assertThat(b.path("alert").isNull()).isTrue();
        assertThat(scalar("SELECT decision_version || ' ' || alert_source FROM predictions WHERE reading_id = ?",
                b.path("readingId").asLong())).isEqualTo(decision + " RULE_TWF");
    }

    @Test
    void modelVersionNotMatchingActivePolicyFallsBack() throws Exception {
        String machine = freeMachine();
        ML.respond(200, mlResponse(0.97, "model-khong-duoc-duyet"));
        JsonNode b = body(ingest(machine, NORMAL_VALUES));
        assertThat(b.at("/prediction/mode").asText()).isEqualTo("RULE_FALLBACK");
        assertThat(b.at("/prediction/errorCode").asText()).isEqualTo("POLICY_MODEL_MISMATCH");
    }

    @Test
    void invalidValuesAreStoredAndOpenDataQualityAlert() throws Exception { // FR-08
        String machine = freeMachine();
        JsonNode b = body(ingest(machine, "{\"airTemperatureK\":298.1}"));
        assertThat(b.path("qualityStatus").asText()).isEqualTo("INVALID");
        assertThat(b.at("/prediction/alertLevel").asText()).isEqualTo("UNRELIABLE");
        assertThat(b.at("/alert/kind").asText()).isEqualTo("DATA_QUALITY");
        assertThat(scalar("SELECT quality_status FROM sensor_readings WHERE id = ?", b.path("readingId").asLong()))
                .isEqualTo("INVALID");
    }

    @Test
    void resendingSameSeqIsIdempotent() throws Exception { // QA-API-01
        String machine = freeMachine();
        long seq = nextSeq();
        JsonNode first = body(ingest(machine, seq, NORMAL_VALUES));
        MvcResult again = ingest(machine, seq, NORMAL_VALUES);
        assertThat(again.getResponse().getStatus()).isEqualTo(200);
        assertThat(body(again).path("readingId").asLong()).isEqualTo(first.path("readingId").asLong());
        assertThat(body(again).path("duplicate").asBoolean()).isTrue();
        assertThat(scalar("""
                SELECT count(*) FROM sensor_readings r JOIN machines m ON m.id = r.machine_id WHERE m.code = ? AND r.seq = ?""",
                machine, seq)).isEqualTo("1");
    }

    @Test
    void labelColumnsAreRejectedAndNotStored() throws Exception { // QA-BE-01
        String machine = freeMachine();
        long seq = nextSeq();
        MvcResult r = ingest(machine, seq, NORMAL_VALUES.replace("}", ",\"Machine failure\":1}"));
        assertThat(r.getResponse().getStatus()).isEqualTo(422);
        assertThat(scalar("""
                SELECT count(*) FROM sensor_readings r JOIN machines m ON m.id = r.machine_id WHERE m.code = ? AND r.seq = ?""",
                machine, seq)).isEqualTo("0");
    }

    @Test
    void unknownMachineIs404AndBadKeyIs401() throws Exception {
        assertThat(ingest("KHONGCO9999", NORMAL_VALUES).getResponse().getStatus()).isEqualTo(404);
        MvcResult bad = perform(json(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/ingest")
                .header("X-API-Key", "mk_ingest_sai_0000000000000000"), "{\"machineId\":\"CNCA0001\",\"seq\":1}"));
        assertThat(bad.getResponse().getStatus()).isEqualTo(401);
    }
}
