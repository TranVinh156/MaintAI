package com.maintai.ops;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

/**
 * Bậc 3 — integration: vòng đời cảnh báo → lệnh công việc (UC03–UC09) trên DB thật: máy trạng thái
 * fn_alert_transition, khoá lạc quan theo version, phân vùng theo khu, nhãn kết quả cho tái huấn luyện (ADR-13).
 */
class WorkOrderLifecycleIT extends IntegrationTestBase {

    String assign(String alert, String area, List<String> ids) throws Exception {
        MvcResult r = perform(as(json(post("/api/alerts/" + alert + "/assign"), """
                {"area":"%s","title":"Kiểm tra tản nhiệt","checklistIds":%s,"additionalInstructions":"IT tự động"}"""
                .formatted(area, JSON.writeValueAsString(ids))), supervisorToken()));
        assertThat(r.getResponse().getStatus()).as(r.getResponse().getContentAsString()).isEqualTo(200);
        return body(r).path("id").asText();
    }

    JsonNode alertJson(String code) throws Exception {
        return body(perform(as(get("/api/alerts/" + code), supervisorToken())));
    }

    int send(String path, String token, String body) throws Exception {
        return perform(as(json(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path), body), token))
                .getResponse().getStatus();
    }

    @Test
    void alertToCompletedWorkOrderHappyPath() throws Exception {
        String alert = openHdfAlert(freeMachine());
        List<String> ids = checklistIds(alert);
        assertThat(ids).isNotEmpty();

        String wo = assign(alert, "Khu A", ids);
        assertThat(wo).startsWith("CV-");

        // KTV Khu A thấy việc trong danh sách của mình
        JsonNode mine = body(perform(as(get("/api/work-orders"), techA())));
        assertThat(mine.findValuesAsText("id")).contains(wo);

        // QA-API-03: không được hoàn tất khi chưa tiếp nhận
        String done = "{\"result\":\"Đã vệ sinh quạt tản nhiệt\",\"completedChecklist\":" + JSON.writeValueAsString(ids) + "}";
        assertThat(send("/api/work-orders/" + wo + "/complete", techA(), done)).isEqualTo(409);

        MvcResult ack = perform(as(post("/api/work-orders/" + wo + "/acknowledge"), techA()));
        assertThat(ack.getResponse().getStatus()).isEqualTo(200);
        assertThat(body(ack).path("status").asText()).isEqualTo("Đang xử lý");
        // bấm lại: idempotent
        assertThat(perform(as(post("/api/work-orders/" + wo + "/acknowledge"), techA())).getResponse().getStatus()).isEqualTo(200);

        // thiếu mục checklist => 422
        assertThat(send("/api/work-orders/" + wo + "/complete", techA(),
                "{\"result\":\"xong\",\"completedChecklist\":[]}")).isEqualTo(422);

        assertThat(send("/api/work-orders/" + wo + "/complete", techA(), done)).isEqualTo(200);
        assertThat(alertJson(alert).path("status").asText()).isEqualTo("closed");
        assertThat(scalar("SELECT status FROM alerts WHERE code = ?", alert)).isEqualTo("RESOLVED");
        assertThat(scalar("SELECT status FROM work_orders WHERE code = ?", wo)).isEqualTo("DONE");

        // cảnh báo đã đóng: không chuyển cấp được nữa (máy trạng thái trong DB)
        assertThat(send("/api/alerts/" + alert + "/escalate", supervisorToken(), "{\"note\":\"muộn\"}")).isIn(409, 422);
    }

    @Test
    void falseAlarmClosesAlertAsFalseAlarm() throws Exception {
        String alert = openHdfAlert(freeMachine());
        String wo = assign(alert, "Khu A", checklistIds(alert));
        assertThat(perform(as(post("/api/work-orders/" + wo + "/acknowledge"), techA())).getResponse().getStatus()).isEqualTo(200);
        assertThat(send("/api/work-orders/" + wo + "/false-alert", techA(), "{\"reason\":\"Cảm biến nhiệt lỏng dây\"}")).isEqualTo(204);
        assertThat(alertJson(alert).path("status").asText()).isEqualTo("false-alarm");
        assertThat(scalar("SELECT status FROM work_orders WHERE code = ?", wo)).isEqualTo("FALSE_ALARM");
    }

    @Test
    void alertCanBeAssignedOnlyOnce() throws Exception {
        String alert = openHdfAlert(freeMachine());
        List<String> ids = checklistIds(alert);
        assign(alert, "Khu A", ids);
        assertThat(send("/api/alerts/" + alert + "/assign", supervisorToken(),
                "{\"area\":\"Khu A\",\"checklistIds\":" + JSON.writeValueAsString(ids) + "}")).isEqualTo(409);
    }

    @Test
    void unknownChecklistItemOrAreaIs422() throws Exception {
        String alert = openHdfAlert(freeMachine());
        assertThat(send("/api/alerts/" + alert + "/assign", supervisorToken(),
                "{\"area\":\"Khu A\",\"checklistIds\":[\"check-999\"]}")).isEqualTo(422);
        assertThat(send("/api/alerts/" + alert + "/assign", supervisorToken(),
                "{\"area\":\"Khu Z\",\"checklistIds\":" + JSON.writeValueAsString(checklistIds(alert)) + "}")).isEqualTo(422);
        // cảnh báo vẫn mở sau hai lần lỗi (transaction đã rollback)
        assertThat(scalar("SELECT status FROM alerts WHERE code = ?", alert)).isEqualTo("OPEN");
    }

    @Test
    void technicianOfOtherAreaCannotTouchWorkOrder() throws Exception {
        String alert = openHdfAlert(freeMachine());
        String wo = assign(alert, "Khu A", checklistIds(alert));
        assertThat(perform(as(get("/api/work-orders/" + wo), techB())).getResponse().getStatus()).isEqualTo(403);
        assertThat(perform(as(post("/api/work-orders/" + wo + "/acknowledge"), techB())).getResponse().getStatus()).isEqualTo(403);
        assertThat(scalar("SELECT status FROM work_orders WHERE code = ?", wo)).isEqualTo("PENDING_ACCEPT");
    }

    @Test
    void technicianCannotAssignOrEscalate() throws Exception {
        String alert = openHdfAlert(freeMachine());
        assertThat(send("/api/alerts/" + alert + "/assign", techA(),
                "{\"area\":\"Khu A\",\"checklistIds\":[\"check-1\"]}")).isEqualTo(403);
        assertThat(send("/api/alerts/" + alert + "/escalate", techA(), "{}")).isEqualTo(403);
    }

    @Test
    void escalatedAlertCanStillBeAssigned() throws Exception {
        String alert = openHdfAlert(freeMachine());
        assertThat(send("/api/alerts/" + alert + "/escalate", supervisorToken(), "{\"note\":\"cần kỹ sư\"}")).isEqualTo(204);
        assertThat(alertJson(alert).path("status").asText()).isEqualTo("escalated");
        assertThat(assign(alert, "Khu A", checklistIds(alert))).startsWith("CV-");
    }
}
