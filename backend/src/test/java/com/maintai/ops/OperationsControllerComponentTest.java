package com.maintai.ops;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.maintai.common.ApiException;
import com.maintai.common.Rows;
import com.maintai.security.CurrentUser;
import com.maintai.security.TokenService;
import com.maintai.security.UserRepository;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Bậc 2 — component: lớp web của OperationsController (định tuyến, xác thực, validate, phân quyền, ánh xạ lỗi)
 * trên Spring MVC thật; tầng service được mock. Không cần DB.
 */
@Tag("component")
@WebMvcTest(OperationsController.class)
@ActiveProfiles("api")
class OperationsControllerComponentTest {
    static final String LEAD_TOKEN = "lead-token";
    static final String TECH_TOKEN = "tech-token";
    static final CurrentUser LEAD = new CurrentUser(10, "Trưởng ca A", "shift_lead", 1, "Khu A");
    static final CurrentUser TECH = new CurrentUser(20, "KTV An", "technician", 1, "Khu A");
    static final String ASSIGN = """
            {"area":"Khu A","title":"Kiểm tra tản nhiệt","checklistIds":["check-1","check-2"],"additionalInstructions":"QA"}""";

    @Autowired MockMvc mvc;
    @MockitoBean WorkflowService workflow;
    @MockitoBean BriefService briefs;
    @MockitoBean Rows rows;
    @MockitoBean EventBroadcaster broadcaster;
    @MockitoBean TokenService tokens;
    @MockitoBean UserRepository users;

    @BeforeEach
    void sessions() {
        when(tokens.verify(LEAD_TOKEN)).thenReturn(LEAD.id());
        when(tokens.verify(TECH_TOKEN)).thenReturn(TECH.id());
        when(users.load(LEAD.id())).thenReturn(LEAD);
        when(users.load(TECH.id())).thenReturn(TECH);
    }

    static String bearer(String token) {
        return "Bearer " + token;
    }

    // ------------------------------------------------------------ xác thực
    @Test
    void noTokenIs401() throws Exception {
        mvc.perform(get("/api/alerts"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("Cần đăng nhập."));
        verify(workflow, never()).listAlerts(anyInt());
    }

    @Test
    void tokenInQueryStringRejectedOutsideSse() throws Exception { // QA-BE-03
        mvc.perform(get("/api/alerts").param("access_token", LEAD_TOKEN)).andExpect(status().isUnauthorized());
    }

    @Test
    void invalidTokenIs401() throws Exception {
        when(tokens.verify("forged")).thenThrow(ApiException.unauthorized("Phiên đăng nhập không hợp lệ hoặc đã hết hạn."));
        mvc.perform(get("/api/alerts").header("Authorization", bearer("forged"))).andExpect(status().isUnauthorized());
    }

    @Test
    void listAlertsDelegatesWithDefaultLimit() throws Exception {
        when(workflow.listAlerts(500)).thenReturn(List.of(Map.of("id", "CB-0001", "status", "new")));
        mvc.perform(get("/api/alerts").header("Authorization", bearer(TECH_TOKEN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value("CB-0001"));
    }

    @Test
    void limitOutOfRangeIs422() throws Exception {
        mvc.perform(get("/api/alerts").param("limit", "0").header("Authorization", bearer(LEAD_TOKEN)))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(get("/api/alerts").param("limit", "abc").header("Authorization", bearer(LEAD_TOKEN)))
                .andExpect(status().isUnprocessableEntity());
    }

    // ------------------------------------------------------------ giao việc
    @Test
    void technicianCannotAssign() throws Exception {
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content(ASSIGN))
                .andExpect(status().isForbidden());
        verify(workflow, never()).assign(any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void leadAssignDelegatesWithBody() throws Exception {
        when(workflow.assign(eq("CB-0001"), eq("Khu A"), eq("Kiểm tra tản nhiệt"), eq(List.of("check-1", "check-2")),
                eq("QA"), any(), any(), any(), eq(LEAD), any())).thenReturn(Map.of("id", "CV-0100", "status", "Chờ tiếp nhận"));
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content(ASSIGN))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("CV-0100"));
    }

    @Test
    void assignWithoutChecklistIs422() throws Exception {
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"area\":\"Khu A\",\"checklistIds\":[]}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.detail").value(containsString("checklistIds")));
    }

    @Test
    void assignPriorityOutOfRangeIs422() throws Exception {
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"area\":\"Khu A\",\"checklistIds\":[\"check-1\"],\"priority\":9}"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void malformedJsonIs422AndNonJsonIs415() throws Exception {
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{not json"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.TEXT_PLAIN).content("x"))
                .andExpect(status().isUnsupportedMediaType());
    }

    @Test
    void conflictFromServicePassesThrough() throws Exception {
        when(workflow.assign(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenThrow(ApiException.conflict("Cảnh báo CB-0001 đã được giao hoặc đã xử lý."));
        mvc.perform(post("/api/alerts/CB-0001/assign").header("Authorization", bearer(LEAD_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content(ASSIGN))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Cảnh báo CB-0001 đã được giao hoặc đã xử lý."));
    }

    // ------------------------------------------------------------ hoàn tất / cảnh báo sai
    @Test
    void completeDefaultsOutcomeToDetectedAndFixed() throws Exception {
        when(workflow.complete(eq("CV-0100"), eq("Đã thay dao"), eq(List.of("check-1")), eq("DETECTED_AND_FIXED"), eq(TECH), any()))
                .thenReturn(Map.of("id", "CV-0100", "status", "Đã hoàn tất"));
        mvc.perform(post("/api/work-orders/CV-0100/complete").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"result\":\"Đã thay dao\",\"completedChecklist\":[\"check-1\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("Đã hoàn tất"));
    }

    @Test
    void completeRejectsBlankResultAndUnknownOutcome() throws Exception {
        mvc.perform(post("/api/work-orders/CV-0100/complete").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"result\":\"  \"}"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/work-orders/CV-0100/complete").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"result\":\"ok\",\"outcome\":\"HACKED\"}"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void falseAlertReturns204() throws Exception {
        mvc.perform(post("/api/work-orders/CV-0100/false-alert").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"Cảm biến lỏng\"}"))
                .andExpect(status().isNoContent());
        verify(workflow).falseAlert(eq("CV-0100"), eq("Cảm biến lỏng"), eq(TECH), any());
    }

    @Test
    void feedbackDecisionMustBeAcceptedOrRejected() throws Exception {
        mvc.perform(post("/api/work-orders/CV-0100/recommendation-feedback").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[{\"recommendationId\":\"rec-1\",\"decision\":\"maybe\"}]}"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/work-orders/CV-0100/recommendation-feedback").header("Authorization", bearer(TECH_TOKEN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"items\":[]}"))
                .andExpect(status().isUnprocessableEntity());
    }

    // ------------------------------------------------------------ lỗi & truy vết
    @Test
    void dbErrorIsMappedWithoutLeakingSchema() throws Exception {
        when(workflow.listAlerts(500)).thenThrow(new DuplicateKeyException("x",
                new SQLException("duplicate key value violates unique constraint \"alerts_one_open_per_machine_kind\"", "23505")));
        mvc.perform(get("/api/alerts").header("Authorization", bearer(LEAD_TOKEN)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(not(containsString("alerts_one_open"))));
    }

    @Test
    void unexpectedErrorIs500WithTraceId() throws Exception {
        when(workflow.listAlerts(500)).thenThrow(new IllegalStateException("bug nội bộ"));
        mvc.perform(get("/api/alerts").header("Authorization", bearer(LEAD_TOKEN))
                        .header("X-Trace-Id", "0123456789abcdef0123456789abcdef"))
                .andExpect(status().isInternalServerError())
                .andExpect(header().string("X-Trace-Id", "01234567-89ab-cdef-0123-456789abcdef"))
                .andExpect(jsonPath("$.detail").value(not(containsString("bug nội bộ"))));
    }

    @Test
    void unknownRouteIs404Json() throws Exception {
        mvc.perform(get("/api/khong-ton-tai").header("Authorization", bearer(LEAD_TOKEN)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").exists());
    }

    @Test
    void corsAllowsViteDevServerOnly() throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/alerts")
                        .header("Origin", "http://localhost:5173").header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/alerts")
                        .header("Origin", "https://evil.example").header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isForbidden());
    }
}
