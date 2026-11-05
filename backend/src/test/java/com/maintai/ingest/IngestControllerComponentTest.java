package com.maintai.ingest;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.maintai.common.ApiException;
import com.maintai.security.ApiKeyService;
import com.maintai.security.TokenService;
import com.maintai.security.UserRepository;
import java.util.Map;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** Bậc 2 — component: cổng nhận dữ liệu cảm biến (UC12) trên Spring MVC thật, hot path được mock. */
@Tag("component")
class IngestControllerComponentTest {
    static final String KEY = "mk_ingest_demo_7f3a9c2e5b1d4f60";
    static final String BODY = """
            {"machineId":"CNCA0004","seq":7,"values":{"airTemperatureK":298.1,"processTemperatureK":308.6,
             "rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":0}}""";

    abstract static class Base {
        @Autowired MockMvc mvc;
        @MockitoBean HotPathService hotPath;
        @MockitoBean ApiKeyService apiKeys;
        @MockitoBean JdbcTemplate jdbc;
        @MockitoBean TokenService tokens;
        @MockitoBean UserRepository users;
    }

    @Nested
    @WebMvcTest(IngestController.class)
    @ActiveProfiles("api")
    class Running extends Base {
        @Test
        void validReadingGoesToHotPath() throws Exception {
            when(hotPath.ingest(any(), any(), isNull())).thenReturn(Map.of("readingId", 1, "level", "NORMAL"));
            mvc.perform(post("/api/ingest").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.level").value("NORMAL"));
            verify(apiKeys).requireIngestKey(KEY);
            verify(hotPath).ingest(argThat(r -> r.machineCode().equals("CNCA0004") && r.seq() == 7), any(), isNull());
        }

        @Test
        void badKeyIs401AndNothingIngested() throws Exception {
            when(apiKeys.requireIngestKey(any())).thenThrow(ApiException.unauthorized("Thiếu hoặc sai API key."));
            mvc.perform(post("/api/ingest").contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isUnauthorized());
            verify(hotPath, never()).ingest(any(), any(), any());
        }

        @Test
        void badEnvelopeIs422() throws Exception {
            mvc.perform(post("/api/ingest").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"machineId\":\"CNCA0004\",\"seq\":-1}"))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("seq")));
        }

        @Test
        void labelLeakRejectedByHotPathIs422() throws Exception { // QA-BE-01
            when(hotPath.ingest(any(), any(), isNull()))
                    .thenThrow(ApiException.unprocessable("Payload chứa cột nhãn bị cấm: Machine failure"));
            mvc.perform(post("/api/ingest").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isUnprocessableEntity());
        }
    }

    @Nested
    @WebMvcTest(IngestController.class)
    @ActiveProfiles("api")
    @TestPropertySource(properties = "maintai.ingest-paused=true")
    class Paused extends Base {
        @Test
        void killSwitchReturns503WithRetryAfter() throws Exception {
            mvc.perform(post("/api/ingest").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(header().string("Retry-After", "30"));
            verify(hotPath, never()).ingest(any(), any(), any());
        }
    }
}
