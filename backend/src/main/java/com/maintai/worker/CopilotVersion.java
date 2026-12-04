package com.maintai.worker;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;

/**
 * Định danh của mọi thứ quyết định nội dung LLM sinh ra (Ch. 24): prompt, Guard, provider, model, digest trọng số,
 * tham số sinh. Tên là {@code copilot-<8 hex>} của JSON có thứ tự khóa cố định, nên cùng cấu hình là cùng tên.
 *
 * <p>Dùng ba nơi: khóa cache của brief_contents (đổi bất kỳ thành phần nào thì nội dung cũ không được phục vụ lại),
 * cột brief_contents.copilot_version, và tên file kết quả đánh giá {@code llm-eval/results/<version>.json}
 * (LlmEvalTest ghi, CopilotVersionTest đòi phải có kết quả đạt cho prompt và Guard hiện tại).
 *
 * <p>Truy xuất (Retrieval.VERSION) và KB không nằm ở đây: LlmEvalTest đánh giá LLM trên đoạn sổ tay cố định, nên đổi
 * truy xuất không cần đánh giá lại LLM. Hai thứ đó vẫn vào khóa cache riêng.
 */
public record CopilotVersion(String promptVersion, String guardVersion, String provider, String model, String digest,
                             Map<String, Object> params) {
    private static final ObjectMapper CANONICAL = new ObjectMapper().configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    public static CopilotVersion of(Llm llm) {
        return new CopilotVersion(Llm.PROMPT_VERSION, Guard.VERSION, llm.provider(), llm.model(), llm.digest(), llm.params());
    }

    public Map<String, Object> fields() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("prompt_version", promptVersion);
        m.put("guard_version", guardVersion);
        m.put("provider", provider);
        m.put("model", model);
        m.put("digest", digest);
        m.put("params", new TreeMap<>(params));
        return m;
    }

    public String version() {
        try {
            byte[] json = CANONICAL.writeValueAsBytes(new TreeMap<>(fields()));
            return "copilot-" + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json)).substring(0, 8);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
