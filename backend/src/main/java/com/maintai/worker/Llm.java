package com.maintai.worker;

import java.util.List;
import java.util.Map;

/**
 * Adapter LLM (bước 13: Worker gửi cảnh báo kèm đoạn sổ tay tới LLM). Mọi adapter trả cùng một cấu trúc;
 * {@link Guard} mới là nơi quyết định nội dung nào được hiển thị — LLM không bao giờ được tin là đúng.
 */
public interface Llm {
    /**
     * brief-v2: bỏ mã máy khỏi prompt. Nội dung sinh ra được cache theo chữ ký (loại hỏng, loại máy, yếu tố rủi ro, KB,
     * prompt, model) và dùng chung cho mọi máy, nên prompt chỉ được chứa đúng những trường đó. Mã máy và số đo do hệ
     * thống hiển thị riêng cho từng cảnh báo (BriefService "Tình trạng thiết bị").
     *
     * <p>brief-v3: yêu cầu viết bước bằng chính từ ngữ của đoạn được trích. Trên KB nguồn thật (kb/SOURCES.md), LLM diễn
     * đạt lại bằng thuật ngữ đoạn không có ("tải", "thông số", "hệ thống"), Guard loại vì không bám nguồn: LlmEvalTest
     * với brief-v2 + guard-v2 chỉ nhận 31/40 bước.
     *
     * <p>Tên này đại diện cho nội dung {@link #SYSTEM_PROMPT}, {@link #userPrompt} và JSON schema đầu ra;
     * CopilotVersionTest ghim mã băm của chúng theo tên, nên sửa prompt mà không đổi tên thì CI đỏ.
     */
    String PROMPT_VERSION = "brief-v3";

    String SYSTEM_PROMPT = """
            Bạn là trợ lý soạn checklist kiểm tra cho kỹ thuật viên bảo trì máy CNC.
            Chỉ dùng thông tin trong các đoạn sổ tay được cung cấp, mỗi đoạn có nhãn như [C1].
            Quy tắc bắt buộc:
            - Mỗi bước kiểm tra phải trích ít nhất một nhãn đoạn trong "citations" và chỉ nói điều đoạn đó nói.
            - Viết bước bằng chính từ ngữ của đoạn được trích: dùng lại tên bộ phận, động từ và thuật ngữ có trong đoạn,
              không thay bằng từ đồng nghĩa và không thêm khái niệm mà đoạn không nhắc tới.
            - Chỉ viết bước mà đoạn sổ tay nêu rõ. Ít bước bám sát đoạn tốt hơn nhiều bước diễn giải.
            - Không đưa ra con số, ngưỡng, thông số nào không có nguyên văn trong đoạn được trích.
            - Không khẳng định nguyên nhân hỏng. Mô hình chỉ ước lượng nguy cơ; nguyên nhân phải được kiểm tra tại máy.
            - Không viết bước an toàn (LOTO, PPE): hệ thống tự chèn nguyên văn quy định an toàn.
            - Có ít nhất một mục trong "uncertainties" nêu điều chưa chắc chắn.
            - Viết tiếng Việt, ngắn gọn, mỗi bước một hành động. Tối đa 5 bước.""";

    record Item(String title, String body, List<String> citations) {}

    record Brief(String summary, List<Item> steps, List<Item> uncertainties) {}

    record Output(Brief brief, String provider, String model, Long tokensIn, Long tokensOut) {}

    /** machineCode chỉ để ghi log / truy vết: KHÔNG đưa vào prompt (xem {@link #PROMPT_VERSION}). */
    record Context(long briefId, long alertId, String machineCode, String machineType, String failureType,
                   String failureTypeName, List<String> causeLabels) {}

    class LlmException extends Exception {
        public LlmException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    String provider();

    String model();

    /**
     * Tham số sinh gửi kèm prompt (temperature, max_tokens…): một phần của {@link CopilotVersion}, ghi vào
     * brief_contents.gen_params.
     */
    Map<String, Object> params();

    /**
     * Định danh bất biến của trọng số model đang trả lời, null nếu server không cho biết. Tag như qwen3.5:9b có thể
     * trỏ sang bản khác sau khi pull lại; digest thì không.
     */
    String digest();

    Output generate(Context ctx, List<Retrieval.Hit> hits) throws LlmException;

    static String userPrompt(Context ctx, List<Retrieval.Hit> hits) {
        StringBuilder chunks = new StringBuilder();
        for (Retrieval.Hit h : hits) {
            chunks.append('[').append(h.label()).append("] ").append(h.chunk().heading()).append('\n')
                    .append(h.chunk().content()).append("\n\n");
        }
        String causes = ctx.causeLabels().isEmpty() ? "không có" : String.join("; ", ctx.causeLabels());
        return "Cảnh báo: nguy cơ hỏng loại " + (ctx.failureType() == null ? "chưa xác định" : ctx.failureType())
                + " (" + (ctx.failureTypeName() == null ? "chưa xác định" : ctx.failureTypeName()) + ") trên máy loại "
                + ctx.machineType() + ".\n"
                + "Yếu tố làm tăng rủi ro theo mô hình: " + causes + ".\n\n"
                + "Đoạn sổ tay:\n" + chunks + "Hãy trả JSON theo schema.";
    }
}
