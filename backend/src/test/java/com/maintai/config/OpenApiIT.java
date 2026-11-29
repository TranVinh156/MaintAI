package com.maintai.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

/** Bậc 3 — integration: Swagger UI và tài liệu OpenAPI trên context thật của profile `api`. */
class OpenApiIT extends IntegrationTestBase {

    JsonNode spec() throws Exception {
        MvcResult r = perform(get("/api/docs/openapi"));
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        return body(r);
    }

    static List<String> securityNames(JsonNode operation) {
        List<String> names = new ArrayList<>();
        operation.path("security").forEach(req -> req.fieldNames().forEachRemaining(names::add));
        return names;
    }

    @Test
    void specDescribesApiWithBearerScheme() throws Exception {
        JsonNode spec = spec();
        assertThat(spec.path("info").path("title").asText()).isEqualTo("MaintAI API");
        assertThat(spec.path("components").path("securitySchemes").path("bearerAuth").path("scheme").asText())
                .isEqualTo("bearer");
        assertThat(spec.path("paths").has("/api/ingest")).isTrue();
        assertThat(spec.path("paths").has("/api/docs/openapi")).isFalse(); // không tự liệt kê chính nó
    }

    @Test
    void bearerOnlyOnRoutesThatNeedLogin() throws Exception {
        JsonNode paths = spec().path("paths");
        assertThat(securityNames(paths.path("/api/auth/me").path("get"))).containsExactly("bearerAuth");
        assertThat(securityNames(paths.path("/api/auth/supervisor/login").path("post"))).isEmpty();
        assertThat(securityNames(paths.path("/api/health").path("get"))).isEmpty();
    }

    @Test
    void currentUserIsNotExposedAsRequestParameter() throws Exception {
        List<String> params = new ArrayList<>();
        spec().path("paths").path("/api/auth/me").path("get").path("parameters")
                .forEach(p -> params.add(p.path("name").asText()));
        assertThat(params).doesNotContain("id", "fullName", "role", "homeAreaId", "homeAreaName");
    }

    @Test
    void swaggerUiIsServedUnderApiDocs() throws Exception {
        MvcResult redirect = perform(get("/api/docs/swagger-ui.html"));
        assertThat(redirect.getResponse().getStatus()).isEqualTo(302);
        assertThat(redirect.getResponse().getRedirectedUrl()).endsWith("/api/docs/swagger-ui/index.html");

        MvcResult ui = perform(get("/api/docs/swagger-ui/index.html"));
        assertThat(ui.getResponse().getStatus()).isEqualTo(200);
        assertThat(ui.getResponse().getContentAsString()).contains("swagger-ui");

        MvcResult config = perform(get("/api/docs/openapi/swagger-config"));
        assertThat(body(config).path("url").asText()).isEqualTo("/api/docs/openapi");
    }
}
