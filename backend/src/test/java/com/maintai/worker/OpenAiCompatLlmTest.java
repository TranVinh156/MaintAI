package com.maintai.worker;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.support.StubHttpServer;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Request gửi tới server kiểu OpenAI (vLLM / Ollama) và cách đọc phản hồi. */
class OpenAiCompatLlmTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String OK = """
            {"choices":[{"finish_reason":"stop","message":{"content":"{\\"summary\\":\\"Tóm tắt\\",\\"steps\\":[],\\"uncertainties\\":[]}"}}],
             "usage":{"prompt_tokens":120,"completion_tokens":30}}""";
    private static final Llm.Context CTX = new Llm.Context(1, 2, "CNCA0001", "M", "HDF", "Tản nhiệt", List.of("Nhiệt độ"));
    private static final List<Retrieval.Hit> HITS = List.of(new Retrieval.Hit(
            new Retrieval.Chunk(10, 20, "Tản nhiệt", "Kiểm tra quạt làm mát.", "SOP-01", "S1"), 1, 1.0, 1.0, 1.0));

    private static JsonNode sentBody(StubHttpServer stub) throws Exception {
        assertEquals(1, stub.bodies().size());
        return JSON.readTree(stub.bodies().get(0));
    }

    @Test
    void sendsReasoningEffortWhenConfigured() throws Exception {
        try (StubHttpServer stub = new StubHttpServer()) {
            stub.respond(200, OK);
            Llm.Output out = new OpenAiCompatLlm(stub.url() + "/v1/", "qwen3.5:9b", "", 10, " none ").generate(CTX, HITS);

            JsonNode body = sentBody(stub);
            assertEquals("none", body.path("reasoning_effort").asText());
            assertFalse(body.path("chat_template_kwargs").path("enable_thinking").asBoolean(true));
            assertEquals("json_schema", body.path("response_format").path("type").asText());
            assertEquals("Tóm tắt", out.brief().summary());
            assertEquals(120L, out.tokensIn());
            assertEquals(30L, out.tokensOut());
        }
    }

    @Test
    void omitsReasoningEffortByDefaultForVllm() throws Exception {
        try (StubHttpServer stub = new StubHttpServer()) {
            stub.respond(200, OK);
            new OpenAiCompatLlm(stub.url() + "/v1", "qwen3.8-27b", "", 10, "").generate(CTX, HITS);
            new OpenAiCompatLlm(stub.url() + "/v1", "qwen3.8-27b", "", 10, null).generate(CTX, HITS);

            for (String raw : stub.bodies()) {
                assertFalse(JSON.readTree(raw).has("reasoning_effort"), raw);
            }
        }
    }

    @Test
    void thinkingThatExhaustsMaxTokensIsAnError() {
        try (StubHttpServer stub = new StubHttpServer()) {
            // Triệu chứng khi Ollama bỏ qua enable_thinking=false: content rỗng, finish_reason=length.
            stub.respond(200, """
                    {"choices":[{"finish_reason":"length","message":{"content":"","reasoning":"..."}}]}""");
            Llm.LlmException e = assertThrows(Llm.LlmException.class,
                    () -> new OpenAiCompatLlm(stub.url() + "/v1", "qwen3.5:9b", "", 10, "").generate(CTX, HITS));
            assertTrue(e.getMessage().contains("max_tokens"), e.getMessage());
        }
    }
}
