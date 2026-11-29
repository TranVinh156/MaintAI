package com.maintai.ops;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import org.junit.jupiter.api.Test;

/** Khi nào nút "Tạo lại hướng dẫn" có tác dụng. Cùng một luật cho cờ canRegenerate và endpoint POST. */
class BriefRegenerateRuleTest {
    private static Map<String, Object> brief(long id, String status) {
        return Map.of("id", id, "status", status);
    }

    @Test
    void onlyErrorFallbackOrMissingBriefsCanBeRegenerated() {
        assertNull(BriefService.regenerateBlocker(null, null)); // chưa có brief
        assertNull(BriefService.regenerateBlocker(brief(1, "ERROR"), brief(1, "ERROR")));
        assertNull(BriefService.regenerateBlocker(brief(1, "FALLBACK"), brief(1, "FALLBACK")));
        // Lần tạo lại trước vừa lỗi, KTV vẫn đang xem checklist chuẩn: được thử tiếp.
        assertNull(BriefService.regenerateBlocker(brief(1, "FALLBACK"), brief(2, "ERROR")));
    }

    @Test
    void uselessOrConcurrentRegenerationIsRefusedWithAReason() {
        assertTrue(BriefService.regenerateBlocker(brief(1, "READY"), brief(1, "READY")).contains("cùng nội dung"));
        assertTrue(BriefService.regenerateBlocker(brief(1, "INSUFFICIENT_EVIDENCE"), brief(1, "INSUFFICIENT_EVIDENCE"))
                .contains("chưa đủ bằng chứng"));
        assertTrue(BriefService.regenerateBlocker(brief(1, "FALLBACK"), brief(2, "GENERATING")).contains("đang được soạn"));
        assertTrue(BriefService.regenerateBlocker(brief(2, "PENDING"), brief(2, "PENDING")).contains("đang được soạn"));
    }
}
