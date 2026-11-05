package com.maintai.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Bậc 1 — unit: quyết định dự đoán của hot path (không DB). ML và policy được mock bằng Mockito.
 * Bao phủ: doer-checker (luật thắng model), dự phòng bằng luật khi ML lỗi, FR-08 (dữ liệu lỗi không bao giờ NORMAL).
 */
class HotPathDecisionTest {
    static final ObjectMapper JSON = new ObjectMapper();
    static final OffsetDateTime NOW = OffsetDateTime.parse("2026-11-04T07:00:00Z");
    static final PolicyService.Policy POLICY = new PolicyService.Policy("pol-1", "model-1", 0.30, 0.60);

    /** Bản ghi bình thường (không luật nào kích hoạt). */
    static final String NORMAL = """
            {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":0}""";
    /** HDF: Delta T < 8.6 K và tốc độ < 1380 rpm (giống qa/api/test_workflow.py). */
    static final String HDF = """
            {"airTemperatureK":302.0,"processTemperatureK":309.0,"rotationalSpeedRpm":1300,"torqueNm":60.0,"toolWearMin":50}""";

    MlClient ml;
    PolicyService policies;
    HotPathService hotPath;

    @BeforeEach
    void setUp() {
        ml = mock(MlClient.class);
        policies = mock(PolicyService.class);
        when(policies.active()).thenReturn(POLICY);
        hotPath = new HotPathService(null, null, ml, policies, null);
    }

    static DataContract.Result contract(String values) throws Exception {
        return DataContract.check(JSON.readTree(values), NOW, NOW, List.of(), null);
    }

    static MlClient.Result mlOk(double risk, String modelVersion) {
        return new MlClient.Result("OK", risk, Map.of("HDF", 0.7, "TWF", 0.1), modelVersion, List.of(), List.of(), 3.0);
    }

    @ParameterizedTest(name = "risk {0} -> {1}")
    @CsvSource({"0.10, NORMAL", "0.30, WATCH", "0.59, WATCH", "0.60, INSPECT", "0.95, INSPECT"})
    void policyThresholdsApplyToMlRisk(double risk, String level) throws Exception {
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(risk, "model-1"));
        HotPathService.Decision d = hotPath.decide(contract(NORMAL), "L");
        assertThat(d.mode()).isEqualTo("ML");
        assertThat(d.level()).isEqualTo(level);
        assertThat(d.alertSource()).isEqualTo("ML");
        assertThat(d.policyVersion()).isEqualTo("pol-1");
    }

    @Test
    void doerCheckerRuleOverridesLowModelRisk() throws Exception {
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.05, "model-1"));
        HotPathService.Decision d = hotPath.decide(contract(HDF), "L");
        assertThat(d.level()).isEqualTo("INSPECT");
        assertThat(d.alertSource()).isEqualTo("RULE");
        assertThat(d.flags().hdf()).isTrue();
    }

    @Test
    void failureTypeComesFromModelWhenModelRaisedTheAlert() throws Exception {
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.9, "model-1"));
        assertThat(HotPathService.failureType(hotPath.decide(contract(NORMAL), "L"))).isEqualTo("HDF");
    }

    @Test
    void mlUnavailableFallsBackToRules() throws Exception {
        when(ml.predict(anyMap(), anyBoolean())).thenThrow(new MlClient.MlUnavailable("timeout", null));
        HotPathService.Decision rule = hotPath.decide(contract(HDF), "L");
        assertThat(rule.mode()).isEqualTo("RULE_FALLBACK");
        assertThat(rule.errorCode()).isEqualTo("ML_UNAVAILABLE");
        assertThat(rule.level()).isEqualTo("INSPECT");
        assertThat(HotPathService.failureType(rule)).isEqualTo("HDF");

        HotPathService.Decision quiet = hotPath.decide(contract(NORMAL), "L");
        assertThat(quiet.level()).isEqualTo("NORMAL");
    }

    @Test
    void modelRejectingRecordIsUnreliableNotNormal() throws Exception {
        when(ml.predict(anyMap(), anyBoolean()))
                .thenReturn(new MlClient.Result("REJECTED", null, Map.of(), "model-1", List.of(), List.of("OOD"), 2.0));
        HotPathService.Decision d = hotPath.decide(contract(NORMAL), "L");
        assertThat(d.errorCode()).isEqualTo("ML_UNRELIABLE");
        assertThat(d.level()).isEqualTo("UNRELIABLE");
    }

    @Test
    void policyForAnotherModelIsRejected() throws Exception {
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.9, "model-2"));
        HotPathService.Decision d = hotPath.decide(contract(NORMAL), "L");
        assertThat(d.mode()).isEqualTo("RULE_FALLBACK");
        assertThat(d.errorCode()).isEqualTo("POLICY_MODEL_MISMATCH");
    }

    @Test
    void noActivePolicyFallsBackToRules() throws Exception {
        when(policies.active()).thenReturn(null);
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.9, "model-1"));
        assertThat(hotPath.decide(contract(NORMAL), "L").errorCode()).isEqualTo("NO_ACTIVE_POLICY");
    }

    @Test
    void invalidReadingNeverCallsModelAndIsNeverNormal() throws Exception { // FR-08
        HotPathService.Decision d = hotPath.decide(contract("{\"airTemperatureK\":298.1}"), "L");
        assertThat(d.mode()).isEqualTo("ERROR");
        assertThat(d.level()).isEqualTo("UNRELIABLE");
        assertThat(d.errorCode()).isEqualTo("INVALID_INPUT");
        verify(ml, never()).predict(anyMap(), anyBoolean());
    }

    @Test
    void policyLevelTreatsMissingRiskAsUnreliable() {
        assertThat(POLICY.level(null)).isEqualTo("UNRELIABLE");
        assertThat(POLICY.level(Double.NaN)).isEqualTo("UNRELIABLE");
    }
}
