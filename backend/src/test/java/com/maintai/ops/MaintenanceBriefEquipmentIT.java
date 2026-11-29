package com.maintai.ops;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Bậc 3 — yêu cầu 2.3 "tóm tắt trạng thái thiết bị và tín hiệu cảm biến liên quan": khối "Tình trạng thiết bị" của
 * brief do hệ thống dựng từ bản ghi đã mở cảnh báo, không qua LLM, nên có ngay cả khi brief còn đang soạn.
 */
class MaintenanceBriefEquipmentIT extends IntegrationTestBase {

    @Test
    void briefCarriesSystemBuiltEquipmentStatusBeforeTheLlmRuns() throws Exception {
        String machine = freeMachine();
        String alert = openHdfAlert(machine);

        JsonNode b = body(perform(as(get("/api/alerts/" + alert + "/brief"), supervisorToken())));
        assertThat(b.path("status").asText()).isEqualTo("PENDING"); // IT không chạy worker
        JsonNode e = b.path("equipmentStatus");
        assertThat(e.path("alertId").asText()).isEqualTo(alert);
        assertThat(e.path("machineId").asText()).isEqualTo(machine);
        assertThat(e.path("failureTypeCode").asText()).isEqualTo("HDF");
        assertThat(e.path("dataQuality").asText()).isEqualTo("VALID");

        // ML giả trả 503 => hot path chấm bằng luật: không có risk score hay SHAP để hiển thị, chỉ có luật kích hoạt.
        assertThat(e.path("source").asText()).isEqualTo("RULE");
        assertThat(e.path("riskScore").isNull()).isTrue();
        assertThat(e.path("modelVersion").asText()).isEqualTo("Rule Engine");
        assertThat(e.path("ruleHits")).extracting(JsonNode::asText).containsExactly("HDF · Tản nhiệt");
        assertThat(e.path("riskFactors")).isEmpty();

        // Đúng số đo của bản ghi HDF_VALUES, định dạng kiểu Việt như danh sách cảnh báo.
        List<String> readings = new ArrayList<>();
        e.path("readings").forEach(r -> readings.add(
                r.path("label").asText() + " " + r.path("value").asText() + " " + r.path("unit").asText()));
        assertThat(readings).containsExactly("Nhiệt độ khí 302,0 K", "Nhiệt độ quy trình 309,0 K",
                "Tốc độ quay 1300 vòng/phút", "Mô-men xoắn 60,0 Nm", "Độ mòn dụng cụ 50 phút");
    }
}
