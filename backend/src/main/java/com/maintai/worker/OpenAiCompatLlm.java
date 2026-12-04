package com.maintai.worker;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * LLM tự host sau API kiểu OpenAI (vLLM, Ollama) — LLM_PROVIDER=openai_compat.
 * Cấu hình: LOCAL_LLM_BASE_URL (vd. http://host/v1), LOCAL_LLM_MODEL, VLLM_API_KEY, LLM_REASONING_EFFORT — chỉ nạp ở
 * container worker.
 *
 * <p>Ép đầu ra theo JSON schema của {@link Llm.Brief} bằng {@code response_format: json_schema} (guided decoding
 * của vLLM / grammar của Ollama) và tắt khối suy luận của Qwen3 ({@code enable_thinking: false}). Ollama bỏ qua
 * {@code chat_template_kwargs}: với Ollama đặt LLM_REASONING_EFFORT=none, nếu không model "thinking" tiêu hết
 * max_tokens vào suy luận và trả content rỗng. Vẫn bóc {@code <think>} và rào ```json phòng khi server bỏ qua các tuỳ
 * chọn đó. Nội dung sinh ra luôn đi qua {@link Guard}.
 *
 * <p>{@link #digest()} hỏi {@code GET /api/tags} của Ollama (gốc URL, bỏ {@code /v1}) để biết đúng bản trọng số đang
 * trả lời; vLLM không có API này nên digest là null.
 */
public class OpenAiCompatLlm implements Llm {
    static final Map<String, Object> ITEM_SCHEMA = Map.of(
            "type", "object",
            "properties", Map.of("title", Map.of("type", "string"), "body", Map.of("type", "string"),
                    "citations", Map.of("type", "array", "items", Map.of("type", "string"))),
            "required", List.of("title", "body", "citations"),
            "additionalProperties", false);
    static final Map<String, Object> OUTPUT_SCHEMA = Map.of(
            "type", "object",
            "properties", Map.of("summary", Map.of("type", "string"),
                    "steps", Map.of("type", "array", "items", ITEM_SCHEMA),
                    "uncertainties", Map.of("type", "array", "items", ITEM_SCHEMA)),
            "required", List.of("summary", "steps", "uncertainties"),
            "additionalProperties", false);

    static final double TEMPERATURE = 0.2;
    static final int MAX_TOKENS = 2000; // max_model_len của server là 10 000 token; prompt (5 đoạn) khoảng 2 000
    static final Duration DIGEST_TTL = Duration.ofMinutes(5);

    private final String chatUrl;
    private final String tagsUrl;
    private volatile String cachedDigest;
    private volatile long digestCheckedAt;
    private final String model;
    private final String apiKey;
    private final Duration timeout;
    private final String reasoningEffort;
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http;

    public OpenAiCompatLlm(String baseUrl, String model, String apiKey, int timeoutSeconds, String reasoningEffort) {
        if (baseUrl == null || baseUrl.isBlank() || model == null || model.isBlank()) {
            throw new IllegalArgumentException("LLM_PROVIDER=openai_compat cần LOCAL_LLM_BASE_URL và LOCAL_LLM_MODEL");
        }
        this.chatUrl = baseUrl.replaceAll("/+$", "") + "/chat/completions";
        this.tagsUrl = baseUrl.replaceAll("/+$", "").replaceAll("/v1$", "") + "/api/tags";
        this.model = model;
        this.apiKey = apiKey;
        this.timeout = Duration.ofSeconds(timeoutSeconds);
        this.reasoningEffort = reasoningEffort == null || reasoningEffort.isBlank() ? null : reasoningEffort.trim();
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }

    @Override
    public String provider() {
        return "openai_compat";
    }

    @Override
    public String model() {
        return model;
    }

    @Override
    public Map<String, Object> params() {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("temperature", TEMPERATURE);
        p.put("max_tokens", MAX_TOKENS);
        p.put("enable_thinking", false);
        p.put("response_format", "json_schema strict");
        if (reasoningEffort != null) {
            p.put("reasoning_effort", reasoningEffort);
        }
        return p;
    }

    /** Digest của model theo Ollama, nhớ {@link #DIGEST_TTL}: pull lại model trong lúc worker chạy cũng bị phát hiện. */
    @Override
    public String digest() {
        long now = System.nanoTime();
        if (digestCheckedAt != 0 && now - digestCheckedAt < DIGEST_TTL.toNanos()) {
            return cachedDigest;
        }
        cachedDigest = fetchDigest();
        digestCheckedAt = now;
        return cachedDigest;
    }

    private String fetchDigest() {
        try {
            HttpResponse<String> resp = http.send(HttpRequest.newBuilder(URI.create(tagsUrl)).timeout(Duration.ofSeconds(5))
                    .GET().build(), HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() != 200) {
                return null;
            }
            for (JsonNode m : json.readTree(resp.body()).path("models")) {
                String name = m.path("name").asText();
                if (model.equals(name) || model.equals(m.path("model").asText()) || (model + ":latest").equals(name)) {
                    String d = m.path("digest").asText("");
                    return d.isBlank() ? null : d.replaceFirst("^sha256:", "");
                }
            }
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    public Output generate(Context ctx, List<Retrieval.Hit> hits) throws LlmException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("temperature", TEMPERATURE);
        body.put("max_tokens", MAX_TOKENS);
        body.put("messages", List.of(Map.of("role", "system", "content", SYSTEM_PROMPT),
                Map.of("role", "user", "content", Llm.userPrompt(ctx, hits))));
        body.put("response_format", Map.of("type", "json_schema",
                "json_schema", Map.of("name", "maintenance_brief", "strict", true, "schema", OUTPUT_SCHEMA)));
        body.put("chat_template_kwargs", Map.of("enable_thinking", false));
        if (reasoningEffort != null) {
            body.put("reasoning_effort", reasoningEffort); // không gửi mặc định: vLLM có thể từ chối giá trị lạ
        }

        HttpResponse<String> resp;
        try {
            HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(chatUrl)).timeout(timeout)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body)));
            if (apiKey != null && !apiKey.isBlank()) {
                req.header("Authorization", "Bearer " + apiKey);
            }
            resp = http.send(req.build(), HttpResponse.BodyHandlers.ofString());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new LlmException("bị ngắt", e);
        } catch (Exception e) {
            throw new LlmException("không gọi được LLM: " + e.getClass().getSimpleName(), e);
        }
        if (resp.statusCode() != 200) {
            // Không đưa body lỗi vào thông điệp: có thể chứa chi tiết nội bộ của server LLM.
            throw new LlmException("LLM HTTP " + resp.statusCode(), null);
        }
        try {
            JsonNode root = json.readTree(resp.body());
            JsonNode choice = root.path("choices").path(0);
            String finish = choice.path("finish_reason").asText("");
            if ("length".equals(finish)) {
                throw new LlmException("LLM bị cắt do max_tokens", null);
            }
            Brief brief = json.readValue(extractJson(choice.path("message").path("content").asText("")), Brief.class);
            JsonNode usage = root.path("usage");
            return new Output(brief, provider(), model,
                    usage.has("prompt_tokens") ? usage.get("prompt_tokens").asLong() : null,
                    usage.has("completion_tokens") ? usage.get("completion_tokens").asLong() : null);
        } catch (LlmException e) {
            throw e;
        } catch (Exception e) {
            throw new LlmException("LLM trả JSON không hợp lệ", e);
        }
    }

    /** Bỏ khối suy luận và rào markdown, lấy đối tượng JSON ngoài cùng. */
    static String extractJson(String content) throws LlmException {
        String c = content.replaceAll("(?s)<think>.*?</think>", "").trim();
        int start = c.indexOf('{');
        int end = c.lastIndexOf('}');
        if (start < 0 || end <= start) {
            throw new LlmException("LLM không trả đối tượng JSON", null);
        }
        return c.substring(start, end + 1);
    }
}
