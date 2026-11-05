package com.maintai.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

/** Bậc 1 — unit: trace id cho mỗi request (gốc chuỗi truy vết trong runbook). */
class TraceFilterTest {

    @Test
    void nginxRequestIdWithoutDashesIsAccepted() {
        assertThat(TraceFilter.parse("0123456789abcdef0123456789abcdef"))
                .isEqualTo(UUID.fromString("01234567-89ab-cdef-0123-456789abcdef"));
    }

    @Test
    void validUuidKeptInvalidReplaced() {
        UUID id = UUID.randomUUID();
        assertThat(TraceFilter.parse(" " + id + " ")).isEqualTo(id);
        assertThat(TraceFilter.parse("not-a-uuid")).isNotNull();
        assertThat(TraceFilter.parse(null)).isNotNull();
    }

    @Test
    void filterEchoesTraceIdAndStoresItOnRequest() throws Exception {
        UUID id = UUID.randomUUID();
        var req = new MockHttpServletRequest("GET", "/api/health");
        req.addHeader("X-Trace-Id", id.toString());
        var res = new MockHttpServletResponse();
        new TraceFilter().doFilter(req, res, new MockFilterChain());
        assertThat(res.getHeader("X-Trace-Id")).isEqualTo(id.toString());
        assertThat(TraceFilter.of(req)).isEqualTo(id);
    }
}
