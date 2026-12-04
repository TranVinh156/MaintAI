package com.maintai.config;

import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Toàn bộ cấu hình đọc từ biến môi trường (application.yml). */
@ConfigurationProperties(prefix = "maintai")
public record AppProperties(
        String appEnv,
        String sessionSecret,
        long sessionTtlSeconds,
        String otpDevCode,
        long otpTtlSeconds,
        int otpMaxAttempts,
        String inferenceMode,
        String mlUrl,
        long mlTimeoutMs,
        boolean ingestPaused,
        boolean watchdogEnabled,
        long watchdogIntervalSeconds,
        long staleAfterSeconds,
        boolean alertAutoEscalate,
        String corsOrigins,
        String timezone,
        String ai4iPath,
        Worker worker,
        Llm llm,
        Simulator simulator,
        Seed seed) {

    public record Worker(int pollSeconds, int lockTimeoutSeconds, int maxAttempts, boolean copilotEnabled) {}

    /**
     * provider: offline | anthropic (model) | openai_compat (baseUrl, localModel, apiKey — vLLM/Ollama tự host).
     * reasoningEffort: gửi thành {@code reasoning_effort} khi khác rỗng (Ollama: "none" để tắt thinking).
     * modelDigest: digest trọng số đã qua đánh giá (LLM_MODEL_DIGEST); khác rỗng mà model đang chạy có digest khác thì
     * worker không gọi LLM, hiển thị checklist chuẩn.
     */
    public record Llm(String provider, String model, int timeoutSeconds, String baseUrl, String localModel, String apiKey,
                      String reasoningEffort, String modelDigest) {}

    public record Simulator(String apiUrl, String apiKey, double intervalSeconds, double failureRate,
                            double faultRate, String machines, long seed) {}

    public record Seed(double hours, boolean force) {}

    public boolean isDev() {
        return "dev".equalsIgnoreCase(appEnv);
    }

    /** Mã OTP cố định chỉ có hiệu lực khi APP_ENV=dev: ở môi trường thật nó cho phép ai cũng đăng nhập được. */
    public String effectiveOtpDevCode() {
        return isDev() && otpDevCode != null && !otpDevCode.isBlank() ? otpDevCode.trim() : null;
    }

    public ZoneId zone() {
        return ZoneId.of(timezone);
    }

    public List<String> corsOriginList() {
        return Arrays.stream(corsOrigins.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
    }
}
