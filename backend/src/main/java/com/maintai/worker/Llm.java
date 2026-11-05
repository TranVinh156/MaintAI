package com.maintai.worker;

import java.util.List;

/**
 * Adapter LLM (bước 13: Worker gửi cảnh báo kèm đoạn sổ tay tới LLM). Mọi adapter trả cùng một cấu trúc;
 * {@link Guard} mới là nơi quyết định nội dung nào được hiển thị — LLM không bao giờ được tin là đúng.
 */
public interface Llm {
    String PROMPT_VERSION = "brief-v1";

    String SYSTEM_PROMPT = """
            Bạn là trợ lý soạn checklist kiểm tra cho kỹ thuật viên bảo trì máy CNC.
            Chỉ dùng thông tin trong các đoạn sổ tay được cung cấp, mỗi đoạn có nhãn như [C1].
            Quy tắc bắt buộc:
            - Mỗi bước kiểm tra phải trích ít nhất một nhãn đoạn trong "citations" và chỉ nói điều đoạn đó nói.
            - Không đưa ra con số, ngưỡng, thông số nào không có nguyên văn trong đoạn được trích.
            - Không khẳng định nguyên nhân hỏng. Mô hình chỉ ước lượng nguy cơ; nguyên nhân phải được kiểm tra tại máy.
            - Không viết bước an toàn (LOTO, PPE): hệ thống tự chèn nguyên văn quy định an toàn.
            - Có ít nhất một mục trong "uncertainties" nêu điều chưa chắc chắn.
            - Viết tiếng Việt, ngắn gọn, mỗi bước một hành động. Tối đa 5 bước.""";

    record Item(String title, String body, List<String> citations) {}

    record Brief(String summary, List<Item> steps, List<Item> uncertainties) {}

    record Output(Brief brief, String provider, String model, Long tokensIn, Long tokensOut) {}

    record Context(long briefId, long alertId, String machineCode, String machineType, String failureType,
                   String failureTypeName, List<String> causeLabels) {}

    class LlmException extends Exception {
        public LlmException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    String provider();

    String model();

    Output generate(Context ctx, List<Retrieval.Hit> hits) throws LlmException;

    static String userPrompt(Context ctx, List<Retrieval.Hit> hits) {
        StringBuilder chunks = new StringBuilder();
        for (Retrieval.Hit h : hits) {
            chunks.append('[').append(h.label()).append("] ").append(h.chunk().heading()).append('\n')
                    .append(h.chunk().content()).append("\n\n");
        }
        String causes = ctx.causeLabels().isEmpty() ? "không có" : String.join("; ", ctx.causeLabels());
        return "Cảnh báo: nguy cơ hỏng loại " + (ctx.failureType() == null ? "chưa xác định" : ctx.failureType())
                + " (" + (ctx.failureTypeName() == null ? "chưa xác định" : ctx.failureTypeName()) + ") trên máy "
                + ctx.machineCode() + " (loại " + ctx.machineType() + ").\n"
                + "Yếu tố làm tăng rủi ro theo mô hình: " + causes + ".\n\n"
                + "Đoạn sổ tay:\n" + chunks + "Hãy trả JSON theo schema.";
    }
}
