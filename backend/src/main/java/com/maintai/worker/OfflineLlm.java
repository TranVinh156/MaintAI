package com.maintai.worker;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Bộ sinh tất định từ chính các đoạn truy xuất, không gọi mạng (LLM_PROVIDER=offline, mặc định).
 * Dùng cho dev/demo/test và khi không có khoá; vẫn đi qua Guard như LLM thật.
 */
public class OfflineLlm implements Llm {
    @Override
    public String provider() {
        return "offline";
    }

    @Override
    public String model() {
        return "offline-template-v1";
    }

    @Override
    public java.util.Map<String, Object> params() {
        return java.util.Map.of();
    }

    /** Mẫu cố định trong code: tên model đã là định danh của nội dung. */
    @Override
    public String digest() {
        return model();
    }

    @Override
    public Output generate(Context ctx, List<Retrieval.Hit> hits) {
        List<Item> steps = new ArrayList<>();
        for (Retrieval.Hit h : hits.subList(0, Math.min(3, hits.size()))) {
            String heading = h.chunk().heading();
            String title = heading.substring(heading.lastIndexOf('·') + 1).trim();
            String first = h.chunk().content().trim().split("(?<=[.!?])\\s+")[0];
            steps.add(new Item(title, first, List.of(h.label())));
        }
        String name = ctx.failureTypeName() == null ? "chưa xác định" : ctx.failureTypeName().toLowerCase(Locale.ROOT);
        Brief brief = new Brief(
                // Không nhắc mã máy: nội dung được cache dùng chung cho mọi máy cùng chữ ký (Llm.PROMPT_VERSION).
                "Gợi ý kiểm tra cho nguy cơ " + name + " trên máy loại " + ctx.machineType()
                        + ", dựa trên các đoạn sổ tay liên quan nhất.",
                steps,
                List.of(new Item("Nguyên nhân chưa được xác nhận",
                        "Mô hình chỉ ước lượng nguy cơ từ dữ liệu cảm biến; cần quan sát thực tế tại máy trước khi kết luận nguyên nhân.",
                        List.of())));
        return new Output(brief, provider(), model(), null, null);
    }
}
