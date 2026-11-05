package com.maintai.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.common.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;

/**
 * Bậc 1 — unit: kiểm tra phong bì của POST /api/ingest. Sai phong bì => 422; sai bên trong "values" KHÔNG phải lỗi
 * API (đó là việc của data contract, xem DataContractTest).
 */
class IngestEnvelopeTest {
    static final ObjectMapper JSON = new ObjectMapper();

    static HotPathService.Reading parse(String json) throws Exception {
        return IngestController.parse(JSON.readTree(json));
    }

    @Test
    void fullEnvelopeParsed() throws Exception {
        HotPathService.Reading r = parse("""
                {"machineId":"CNCA0004","seq":12,"measuredAt":"2026-11-04T07:00:00+07:00","sourceRowId":42,
                 "values":{"torqueNm":40}}""");
        assertThat(r.machineCode()).isEqualTo("CNCA0004");
        assertThat(r.seq()).isEqualTo(12);
        assertThat(r.measuredAt()).isNotNull();
        assertThat(r.sourceRowId()).isEqualTo(42);
        assertThat(r.values().get("torqueNm").asInt()).isEqualTo(40);
    }

    @Test
    void missingValuesBecomesEmptyObjectNotError() throws Exception {
        HotPathService.Reading r = parse("{\"machineId\":\"CNCA0004\",\"seq\":0}");
        assertThat(r.values().isObject()).isTrue();
        assertThat(r.values().size()).isZero();
        assertThat(r.measuredAt()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "[]",
            "{\"seq\":1}",
            "{\"machineId\":\"\",\"seq\":1}",
            "{\"machineId\":123,\"seq\":1}",
            "{\"machineId\":\"CNCA000400000000000000000000000000\",\"seq\":1}", // 34 ký tự > 32
            "{\"machineId\":\"CNCA0004\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":-1}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1.5}",
            "{\"machineId\":\"CNCA0004\",\"seq\":\"1\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"measuredAt\":\"hôm qua\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"measuredAt\":\"2026-11-04T07:00:00\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"sourceRowId\":\"x\"}",
            "{\"machineId\":\"CNCA0004\",\"seq\":1,\"values\":[1,2]}",
    })
    void badEnvelopeIs422(String json) {
        assertThatThrownBy(() -> parse(json)).isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.status()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY));
    }
}
