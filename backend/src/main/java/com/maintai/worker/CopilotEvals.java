package com.maintai.worker;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;

/**
 * Kết quả đánh giá LLM đi kèm jar: {@code src/main/resources/llm-eval/results/<copilot_version>.json}, do LlmEvalTest
 * ghi sau khi chạy với LLM thật và được commit (G19). Worker chỉ đọc để ghi log khi khởi động xem cấu hình đang chạy đã
 * được đánh giá chưa; CopilotVersionTest trên CI đòi phải có kết quả đạt cho prompt và Guard hiện tại.
 */
public final class CopilotEvals {
    static final String DIR = "llm-eval/results/";
    private static final ObjectMapper JSON = new ObjectMapper();

    private CopilotEvals() {}

    /** Kết quả của đúng phiên bản này, null nếu chưa đánh giá. */
    public static JsonNode result(String copilotVersion) {
        try (InputStream in = CopilotEvals.class.getClassLoader().getResourceAsStream(DIR + copilotVersion + ".json")) {
            return in == null ? null : JSON.readTree(in);
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean passed(String copilotVersion) {
        JsonNode r = result(copilotVersion);
        return r != null && r.path("passed").asBoolean(false);
    }
}
