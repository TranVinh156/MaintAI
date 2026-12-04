package com.maintai.worker;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.errors.AnthropicException;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.StructuredMessage;
import com.anthropic.models.messages.StructuredMessageCreateParams;
import java.time.Duration;
import java.util.List;

/**
 * Claude qua SDK chính thức `anthropic-java` (LLM_PROVIDER=anthropic). Khoá đọc từ ANTHROPIC_API_KEY, chỉ có trong
 * container worker (.env.worker). Đầu ra ép theo schema của {@link Llm.Brief} (structured output); bị từ chối theo
 * chính sách thì API tự chạy lại trên model dự phòng phù hợp (fallbacks: "default").
 */
public class AnthropicLlm implements Llm {
    private final AnthropicClient client;
    private final String model;

    public AnthropicLlm(String model, int timeoutSeconds) {
        this.model = model;
        this.client = AnthropicOkHttpClient.builder()
                .fromEnv()
                .timeout(Duration.ofSeconds(timeoutSeconds))
                .maxRetries(1)
                .build();
    }

    @Override
    public String provider() {
        return "anthropic";
    }

    @Override
    public String model() {
        return model;
    }

    static final long MAX_TOKENS = 4000L;

    @Override
    public java.util.Map<String, Object> params() {
        return java.util.Map.of("max_tokens", MAX_TOKENS, "output", "structured Brief", "fallbacks", "default");
    }

    /**
     * Anthropic không công bố digest; mã model có ngày (snapshot) là định danh bất biến. Lưu ý: fallbacks=default cho
     * phép server chuyển sang model khác khi model chính quá tải, nên mã này là model được yêu cầu.
     */
    @Override
    public String digest() {
        return model;
    }

    @Override
    public Output generate(Context ctx, List<Retrieval.Hit> hits) throws LlmException {
        StructuredMessageCreateParams<Brief> params = MessageCreateParams.builder()
                .model(model)
                .maxTokens(MAX_TOKENS)
                .system(SYSTEM_PROMPT)
                .addUserMessage(Llm.userPrompt(ctx, hits))
                .outputConfig(Brief.class)
                .putAdditionalHeader("anthropic-beta", "server-side-fallback-2026-07-01")
                .putAdditionalBodyProperty("fallbacks", JsonValue.from("default"))
                .build();
        StructuredMessage<Brief> msg;
        try {
            msg = client.messages().create(params);
        } catch (AnthropicException e) {
            throw new LlmException("Anthropic API: " + e.getMessage(), e);
        }
        String stop = msg.stopReason().map(Object::toString).orElse("");
        if ("refusal".equals(stop)) {
            throw new LlmException("LLM từ chối tạo nội dung", null);
        }
        if ("max_tokens".equals(stop)) {
            throw new LlmException("LLM bị cắt do max_tokens", null);
        }
        Brief brief = msg.content().stream().flatMap(cb -> cb.text().stream()).map(t -> t.text()).findFirst()
                .orElseThrow(() -> new LlmException("LLM không trả nội dung văn bản", null));
        return new Output(brief, provider(), model, msg.usage().inputTokens(), msg.usage().outputTokens());
    }
}
