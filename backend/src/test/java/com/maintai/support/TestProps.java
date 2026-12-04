package com.maintai.support;

import com.maintai.config.AppProperties;

/** AppProperties cho unit/component test, khỏi phải lặp 21 tham số của record. Chỉ đổi những gì test cần. */
public final class TestProps {
    public static final String STRONG_SECRET = "qa-unit-secret-0123456789abcdef-0123";

    private String appEnv = "production";
    private String otpDevCode = "";
    private String inferenceMode = "http";
    private String mlUrl = "http://127.0.0.1:1";
    private long mlTimeoutMs = 500;
    private boolean ingestPaused = false;
    private String corsOrigins = "http://localhost:5173";
    private boolean copilotEnabled = false;
    private String llmModelDigest = "";

    private TestProps() {}

    public static TestProps defaults() {
        return new TestProps();
    }

    public TestProps appEnv(String v) { this.appEnv = v; return this; }
    public TestProps otpDevCode(String v) { this.otpDevCode = v; return this; }
    public TestProps inferenceMode(String v) { this.inferenceMode = v; return this; }
    public TestProps mlUrl(String v) { this.mlUrl = v; return this; }
    public TestProps mlTimeoutMs(long v) { this.mlTimeoutMs = v; return this; }
    public TestProps ingestPaused(boolean v) { this.ingestPaused = v; return this; }
    public TestProps corsOrigins(String v) { this.corsOrigins = v; return this; }
    public TestProps copilotEnabled(boolean v) { this.copilotEnabled = v; return this; }
    public TestProps llmModelDigest(String v) { this.llmModelDigest = v; return this; }

    public AppProperties build() {
        return new AppProperties(appEnv, STRONG_SECRET, 3600, otpDevCode, 300, 5, inferenceMode, mlUrl, mlTimeoutMs,
                ingestPaused, false, 60, 1500, false, corsOrigins, "Asia/Ho_Chi_Minh", "../ml/data/ai4i2020.csv",
                new AppProperties.Worker(5, 120, 3, copilotEnabled),
                new AppProperties.Llm("offline", "claude-opus-5-5", 60, "", "", "", "", llmModelDigest),
                new AppProperties.Simulator("http://localhost:8080", "k", 600, 0.02, 0.01, "", 7),
                new AppProperties.Seed(2, false));
    }
}
