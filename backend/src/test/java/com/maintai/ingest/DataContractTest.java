package com.maintai.ingest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.common.ApiException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class DataContractTest {
    static final ObjectMapper JSON = new ObjectMapper();
    static final OffsetDateTime NOW = OffsetDateTime.parse("2026-11-04T07:00:00Z");

    static JsonNode node(String json) throws Exception {
        return JSON.readTree(json);
    }

    static final String OK = """
            {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":0}""";

    @Test
    void validReading() throws Exception {
        DataContract.Result r = DataContract.check(node(OK), NOW, NOW, List.of(), null);
        assertEquals("VALID", r.qualityStatus());
        assertTrue(r.issues().isEmpty());
        assertEquals(1551L, r.values().get("rotational_speed_rpm"));
        assertEquals("L", r.modelRecord("L").get("Type"));
        assertEquals(298.1, r.modelRecord("L").get("Air temperature [K]"));
    }

    @Test
    void missingFieldIsInvalidAndNull() throws Exception {
        DataContract.Result r = DataContract.check(node("""
                {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"toolWearMin":0}"""), null, NOW, List.of(), null);
        assertEquals("INVALID", r.qualityStatus());
        assertTrue(r.issues().containsKey("MISSING_FIELD"));
        assertNull(r.values().get("torque_nm"));
    }

    @Test
    void wrongTypesAreInvalid() throws Exception {
        DataContract.Result r = DataContract.check(node("""
                {"airTemperatureK":"298","processTemperatureK":true,"rotationalSpeedRpm":1551.5,"torqueNm":42.8,"toolWearMin":0}"""),
                null, NOW, List.of(), null);
        assertEquals("INVALID", r.qualityStatus());
        assertTrue(r.issues().get("WRONG_TYPE").detail().contains("rotationalSpeedRpm"));
    }

    @Test
    void physicalLimitAndTemperatureRelation() throws Exception {
        assertTrue(DataContract.check(node(OK.replace("298.1", "420.0")), null, NOW, List.of(), null)
                .issues().containsKey("PHYSICAL_LIMIT"));
        DataContract.Result rel = DataContract.check(node(OK.replace("308.6", "297.0")), null, NOW, List.of(), null);
        assertEquals("INVALID", rel.qualityStatus());
        assertTrue(rel.issues().containsKey("TEMP_RELATION"));
    }

    @Test
    void suspectRulesDoNotNullValues() throws Exception {
        DataContract.Result r = DataContract.check(node(OK.replace("\"toolWearMin\":0", "\"toolWearMin\":300")),
                NOW.minusHours(1), NOW, List.of(), null);
        assertEquals("SUSPECT", r.qualityStatus());
        assertTrue(r.issues().containsKey("OUT_OF_TRAINING_DOMAIN"));
        assertTrue(r.issues().containsKey("CLOCK_SKEW"));
        assertEquals(300L, r.values().get("tool_wear_min"));
    }

    @Test
    void stuckValueAfterThreeIdenticalReadings() throws Exception {
        Map<String, Number> prev = Map.of("air_temp_k", 298.1, "process_temp_k", 308.6, "rotational_speed_rpm", 1551L,
                "torque_nm", 42.8, "tool_wear_min", 0L);
        assertTrue(DataContract.check(node(OK), null, NOW, List.of(prev, prev), null).issues().containsKey("STUCK_VALUE"));
        assertFalse(DataContract.check(node(OK), null, NOW, List.of(prev), null).issues().containsKey("STUCK_VALUE"));
    }

    @Test
    void downgradedSeverityCannotLeaveNullColumnsValid() throws Exception {
        DataContract.Result r = DataContract.check(node("{}"), null, NOW, List.of(), Map.of("MISSING_FIELD", "SUSPECT"));
        assertEquals("INVALID", r.qualityStatus()); // CHECK của sensor_readings
    }

    @Test
    void labelKeysFoundAnywhereIncludingArrays() throws Exception { // QA-BE-01
        assertEquals(List.of("Machine failure"), DataContract.findLabelKeys(node("{\"batch\":[{\"Machine failure\":1}]}")));
        assertEquals(List.of("TWF"), DataContract.findLabelKeys(node("{\"values\":{\"extra\":[{\"TWF\":1}]}}")));
        assertTrue(DataContract.findLabelKeys(node(OK)).isEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"seq\":1}",
            "{\"machineId\":null,\"seq\":1}",
            "{\"machineId\":\"CNCA0004\",\"seq\":-1}",
            "{\"machineId\":\"CNCA0004\",\"seq\":\"1\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1.5}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"values\":\"x\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"measuredAt\":\"hôm qua\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"sourceRowId\":\"a\"}",
            "[]"})
    void malformedEnvelopeIs422(String body) throws Exception {
        ApiException e = assertThrows(ApiException.class, () -> IngestController.parse(node(body)));
        assertEquals(422, e.status().value());
    }

    @Test
    void wellFormedEnvelope() throws Exception {
        HotPathService.Reading r = IngestController.parse(node(
                "{\"machineId\":\"CNCA0004\",\"seq\":7,\"measuredAt\":\"2026-11-04T07:00:00+07:00\",\"values\":" + OK + "}"));
        assertEquals("CNCA0004", r.machineCode());
        assertEquals(7, r.seq());
        assertTrue(r.values().isObject());
    }
}
