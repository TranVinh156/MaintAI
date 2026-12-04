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
 * Bao phủ: doer-checker (luật thắng model), dự phòng bằng luật khi ML lỗi, FR-08 (dữ liệu lỗi không bao giờ NORMAL),
 * quyết định hybrid (V011): tầng WATCH cho cửa sổ mòn dao, cùng bảng quyết định với ml/src/hybrid.py decide().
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
    /** Dao trong cửa sổ mòn 200–240 phút; không luật lõi nào kích hoạt (OSF: 42,8 × 210 = 8.988 < 11.000). */
    static final String TWF = """
            {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":210}""";
    static final PolicyService.Decision HYBRID =
            new PolicyService.Decision("maintai-hybrid-0000000a", true, true, 0.20, RuleEngine.RULES_VERSION);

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

    static PolicyService.Policy withDecision(PolicyService.Decision d) {
        return new PolicyService.Policy("pol-1", "model-1", 0.30, 0.60, d);
    }

    static MlClient.Result mlOk(double risk, String modelVersion) {
        return new MlClient.Result("OK", risk, Map.of("HDF", 0.7, "TWF", 0.1), modelVersion,
                DataContract.CONTRACT_VERSION, List.of(), List.of(), 3.0);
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

    @ParameterizedTest(name = "TWF, risk {0} -> {1} ({2})")
    @CsvSource({"0.10, NORMAL, ML", "0.20, WATCH, RULE_TWF", "0.25, WATCH, RULE_TWF", "0.45, WATCH, ML", "0.70, INSPECT, ML"})
    void twfWindowRaisesNormalToWatchAboveGate(double risk, String level, String source) throws Exception {
        when(policies.active()).thenReturn(withDecision(HYBRID));
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(risk, "model-1"));
        HotPathService.Decision d = hotPath.decide(contract(TWF), "L");
        assertThat(d.level()).isEqualTo(level);
        assertThat(d.alertSource()).isEqualTo(source);
        assertThat(d.decisionVersion()).isEqualTo("maintai-hybrid-0000000a");
    }

    @Test
    void withoutDecisionTwfWindowStaysNormal() throws Exception { // cách chạy trước V011
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.25, "model-1"));
        HotPathService.Decision d = hotPath.decide(contract(TWF), "L");
        assertThat(d.level()).isEqualTo("NORMAL");
        assertThat(d.decisionVersion()).isNull();
    }

    @Test
    void decisionCanSwitchTwfLayerOff() throws Exception {
        when(policies.active()).thenReturn(withDecision(new PolicyService.Decision("maintai-hybrid-0000000b", true, false,
                0.20, RuleEngine.RULES_VERSION)));
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.25, "model-1"));
        HotPathService.Decision d = hotPath.decide(contract(TWF), "L");
        assertThat(d.level()).isEqualTo("NORMAL");
        assertThat(d.decisionVersion()).isEqualTo("maintai-hybrid-0000000b");
    }

    @Test
    void decisionChosenUnderOtherRulesIsIgnoredButCoreRuleStays() throws Exception {
        when(policies.active()).thenReturn(withDecision(new PolicyService.Decision("maintai-hybrid-0000000c", true, true,
                0.20, "maintai-rules-deadbeef")));
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.25, "model-1"));
        HotPathService.Decision twf = hotPath.decide(contract(TWF), "L");
        assertThat(twf.level()).isEqualTo("NORMAL");
        assertThat(twf.decisionVersion()).isNull();

        when(ml.predict(anyMap(), anyBoolean())).thenReturn(mlOk(0.05, "model-1"));
        HotPathService.Decision hdf = hotPath.decide(contract(HDF), "L");
        assertThat(hdf.level()).isEqualTo("INSPECT");
        assertThat(hdf.alertSource()).isEqualTo("RULE");
    }

    @Test
    void ruleFallbackNeverCarriesDecision() throws Exception {
        when(policies.active()).thenReturn(withDecision(HYBRID));
        when(ml.predict(anyMap(), anyBoolean())).thenThrow(new MlClient.MlUnavailable("timeout", null));
        HotPathService.Decision d = hotPath.decide(contract(TWF), "L");
        assertThat(d.mode()).isEqualTo("RULE_FALLBACK");
        assertThat(d.decisionVersion()).isNull();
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
                .thenReturn(new MlClient.Result("REJECTED", null, Map.of(), "model-1", DataContract.CONTRACT_VERSION, List.of(),
                        List.of("OOD"), 2.0));
        HotPathService.Decision d = hotPath.decide(contract(NORMAL), "L");
        assertThat(d.errorCode()).isEqualTo("ML_UNRELIABLE");
        assertThat(d.level()).isEqualTo("UNRELIABLE");
    }

    @ParameterizedTest(name = "ML contract {0}")
    @CsvSource(value = {"maintai-contract-0000000b", "NULL"}, nullValues = "NULL")
    void contractMismatchFallsBackToRulesEvenWhenMlRejects(String mlContract) throws Exception {
        // ML cũ (không gửi contract_version) hay ML dùng khoảng hợp lệ khác: không tin điểm, cũng không tin UNRELIABLE.
        when(ml.predict(anyMap(), anyBoolean())).thenReturn(
                new MlClient.Result("OK", 0.9, Map.of(), "model-1", mlContract, List.of(), List.of(), 2.0),
                new MlClient.Result("REJECTED", null, Map.of(), "model-1", mlContract, List.of(), List.of("OOD"), 2.0));
        for (int i = 0; i < 2; i++) {
            HotPathService.Decision d = hotPath.decide(contract(NORMAL), "L");
            assertThat(d.mode()).isEqualTo("RULE_FALLBACK");
            assertThat(d.errorCode()).isEqualTo("CONTRACT_MISMATCH");
            assertThat(d.level()).isEqualTo("NORMAL");
            assertThat(d.risk()).isNull();
        }
        HotPathService.Decision hdf = hotPath.decide(contract(HDF), "L");
        assertThat(hdf.level()).as("luật lõi vẫn mở cảnh báo khi contract lệch").isEqualTo("INSPECT");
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
