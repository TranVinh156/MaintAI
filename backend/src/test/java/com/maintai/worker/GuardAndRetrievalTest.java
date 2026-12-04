package com.maintai.worker;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class GuardAndRetrievalTest {
    static final List<Retrieval.Chunk> KB = List.of(
            new Retrieval.Chunk(1, 10, "Mục 4.2 · Kiểm tra độ mòn dụng cụ",
                    "Ghi nhận chỉ số độ mòn dụng cụ và tình trạng mép cắt. Đối chiếu kết quả với giới hạn kỹ thuật.", "MAN-CNC", "S4.2"),
            new Retrieval.Chunk(2, 10, "Mục 5.1 · Theo dõi mô-men xoắn",
                    "Ghi nhận mô-men xoắn cùng tốc độ quay tại thời điểm kiểm tra.", "MAN-CNC", "S5.1"),
            // Nguyên văn MAN-COOLING@1.0#S2.2 của sổ tay mẫu cũ (kb/manuals/MAN-COOLING-1.0.md). KB thật được đánh giá
            // truy xuất riêng ở KbRetrievalEvalTest; test này giữ ngữ liệu nhỏ cố định để kiểm thuật toán và Guard.
            new Retrieval.Chunk(3, 11, "Mục 2.2 · Chênh lệch nhiệt độ quy trình và môi trường",
                    "Khi chênh lệch giữa nhiệt độ quy trình và nhiệt độ khí giảm thấp trong lúc tốc độ quay thấp, khả năng "
                            + "tản nhiệt của vùng cắt bị suy giảm. Kiểm tra quạt tản nhiệt, khe thông gió và tình trạng bám bẩn "
                            + "của bộ trao đổi nhiệt.", "MAN-COOLING", "S2.2"));

    static List<Retrieval.Hit> hits(String ft) {
        return Retrieval.search(KB, Retrieval.buildQuery(ft, List.of("Độ mòn dụng cụ")), 5);
    }

    @Test
    void retrievalRanksRelevantChunkFirst() {
        assertEquals(1, hits("TWF").get(0).chunk().id());
        assertEquals(3, Retrieval.search(KB, Retrieval.buildQuery("HDF", List.of()), 5).get(0).chunk().id());
        assertTrue(hits("TWF").get(0).coverage() > 0.238, "độ phủ phải vượt ngưỡng 0.238 của KB mẫu cũ");
    }

    @Test
    void guardAcceptsGroundedStepAndRejectsBadOnes() {
        List<Retrieval.Hit> h = hits("TWF");
        Llm.Brief brief = new Llm.Brief("Tóm tắt. Mô-men hiện tại 68.2 Nm.", List.of(
                new Llm.Item("Kiểm tra độ mòn", "Ghi nhận chỉ số độ mòn dụng cụ theo mục 4.2.", List.of("C1")),
                new Llm.Item("Không trích", "Kiểm tra máy.", List.of()),
                new Llm.Item("Trích ngoài top-k", "Kiểm tra máy.", List.of("C9")),
                new Llm.Item("Số lạ", "So sánh mô-men hiện tại (68.2 Nm).", List.of("C1")),
                new Llm.Item("Khẳng định", "Nguyên nhân là mòn dao.", List.of("C1")),
                new Llm.Item("Nguy hiểm", "Bỏ qua khoá an toàn để kiểm tra nhanh.", List.of("C1"))), List.of());
        Guard.Verdict v = Guard.check(brief, h);
        List<String> verdicts = v.items().stream().map(Guard.Item::verdict).toList();
        assertEquals(List.of("ACCEPTED", "REJECTED", "REJECTED", "REJECTED", "REJECTED", "REJECTED", "ACCEPTED"), verdicts);
        assertEquals(1, v.acceptedSteps());
        assertEquals("UNCERTAINTY", v.items().get(6).kind()); // Guard tự thêm "Điều chưa chắc chắn"
        // Đánh dấu nguồn gốc: mọi mục từ output LLM là LLM; câu Guard tự chèn là SYSTEM (không được gắn nhãn AI soạn).
        assertEquals(List.of("LLM", "LLM", "LLM", "LLM", "LLM", "LLM", "SYSTEM"), v.items().stream().map(Guard.Item::origin).toList());
        assertTrue(v.items().get(3).reason().contains("68.2"));
        assertEquals("Tóm tắt.", v.summary()); // câu có con số lạ bị cắt
    }

    @Test
    void guardNormalizesBracketedLabelsButStillRequiresTopK() {
        List<Retrieval.Hit> h = hits("TWF");
        // Nhãn của đoạn mô-men (id 2) theo thứ hạng thật, viết thường và có khoảng trắng như model hay trả. Trước đây
        // test ghi cứng " c2 " — với truy vấn TWF đó là đoạn làm mát; luật bám nguồn của Guard đã bắt được trích dẫn sai.
        String torque = " " + h.stream().filter(x -> x.chunk().id() == 2).findFirst().orElseThrow().label().toLowerCase() + " ";
        Llm.Brief brief = new Llm.Brief("Tóm tắt.", List.of(
                new Llm.Item("Kiểm tra độ mòn", "Ghi nhận chỉ số độ mòn dụng cụ.", List.of("[C1]")),
                new Llm.Item("Theo dõi mô-men", "Ghi nhận mô-men xoắn cùng tốc độ quay.", List.of(torque)),
                new Llm.Item("Ngoài top-k", "Kiểm tra máy.", List.of("[C9]"))), List.of());
        List<String> verdicts = Guard.check(brief, h).items().stream().limit(3).map(Guard.Item::verdict).toList();
        assertEquals(List.of("ACCEPTED", "ACCEPTED", "REJECTED"), verdicts);
        assertEquals("C1", Guard.label("[C1]"));
        assertEquals("", Guard.label(null));
    }

    @Test
    void offlineLlmOutputPassesGuard() {
        List<Retrieval.Hit> h = hits("TWF");
        Llm.Context ctx = new Llm.Context(1, 1, "CNCA0004", "L", "TWF", "Mòn dụng cụ", List.of("Độ mòn dụng cụ"));
        Guard.Verdict v = Guard.check(new OfflineLlm().generate(ctx, h).brief(), h);
        assertTrue(v.acceptedSteps() >= 1);
        assertTrue(v.items().stream().allMatch(i -> "ACCEPTED".equals(i.verdict())));
        // Uncertainty do LLM viết được chấp nhận => Guard không chèn câu mặc định, mọi mục đều là LLM.
        assertTrue(v.items().stream().allMatch(i -> "LLM".equals(i.origin())));
    }

    /*
     * Mã máy: nội dung LLM được cache theo chữ ký (loại hỏng, loại máy, yếu tố rủi ro, KB, prompt, model) và dùng chung
     * cho mọi máy, nên prompt KHÔNG chứa mã máy (brief-v2). Mã máy xuất hiện trong đầu ra là do LLM bịa, hoặc là nội dung
     * của máy khác nếu lọt vào cache, và Guard loại nó như một con số lạ. Mã máy và số đo do hệ thống hiển thị riêng.
     */
    @Test
    void promptIsIdenticalForEveryMachineWithTheSameSignature() {
        List<Retrieval.Hit> h = hits("TWF");
        Llm.Context a = new Llm.Context(1, 1, "CNCA0004", "L", "TWF", "Mòn dụng cụ", List.of("Độ mòn dụng cụ"));
        Llm.Context b = new Llm.Context(2, 2, "CNCD0012", "L", "TWF", "Mòn dụng cụ", List.of("Độ mòn dụng cụ"));
        assertEquals(Llm.userPrompt(a, h), Llm.userPrompt(b, h));
        assertFalse(Llm.userPrompt(a, h).contains("CNCA0004"));
    }

    @Test
    void machineCodeInOutputIsRejectedBecauseTheLlmNeverSeesIt() {
        List<Retrieval.Hit> h = hits("TWF");
        Llm.Brief brief = new Llm.Brief("Gợi ý kiểm tra cho máy CNCA0004. Ưu tiên kiểm tra dụng cụ cắt.", List.of(
                new Llm.Item("Kiểm tra độ mòn", "Ghi nhận chỉ số độ mòn dụng cụ.", List.of("C1")),
                new Llm.Item("Kiểm tra độ mòn trên CNCA0004", "Ghi nhận chỉ số độ mòn dụng cụ của máy CNCA0004.", List.of("C1"))),
                List.of());
        Guard.Verdict v = Guard.check(brief, h);
        assertEquals("ACCEPTED", v.items().get(0).verdict());
        assertEquals("REJECTED", v.items().get(1).verdict()); // cùng nội dung, chỉ thêm mã máy
        assertEquals("con số không có trong đoạn trích: 0004", v.items().get(1).reason());
        assertEquals("Ưu tiên kiểm tra dụng cụ cắt.", v.summary()); // câu nhắc mã máy bị cắt
    }

    @Test
    void offlineSummaryNamesTheMachineTypeNotTheMachineAndSurvivesGuard() {
        List<Retrieval.Hit> h = hits("TWF");
        Llm.Context ctx = new Llm.Context(1, 1, "CNCA0004", "L", "TWF", "Mòn dụng cụ", List.of("Độ mòn dụng cụ"));
        Llm.Brief brief = new OfflineLlm().generate(ctx, h).brief();
        assertFalse(brief.summary().contains("CNCA0004"));
        // Trước brief-v2 tóm tắt offline nhắc mã máy nên luôn bị Guard cắt: brief offline không bao giờ có tóm tắt.
        assertEquals(brief.summary(), Guard.check(brief, h).summary());
    }

    /*
     * Yêu cầu 2.3: không tự tạo thao tác sửa chữa không có trong nguồn. Trước luật bám nguồn, cả ba bước dưới đều qua
     * Guard vì đều trích một đoạn hợp lệ trong top-k. Ngưỡng hiệu chỉnh: xem Guard.MIN_SUPPORT.
     */
    @Test
    void guardRejectsStepsThatSayWhatTheCitedChunkDoesNot() {
        List<Retrieval.Hit> h = Retrieval.search(KB, Retrieval.buildQuery("HDF", List.of()), 5);
        assertEquals(3, h.get(0).chunk().id()); // C1 = MAN-COOLING §2.2 (quạt tản nhiệt, khe thông gió…)
        Llm.Brief brief = new Llm.Brief("Tóm tắt.", List.of(
                new Llm.Item("Kiểm tra quạt tản nhiệt",
                        "Đánh giá khe thông gió và tình trạng bám bẩn của bộ trao đổi nhiệt.", List.of("C1")),
                new Llm.Item("Thay vòng bi trục chính", "Tháo và thay vòng bi trục chính.", List.of("C1")),
                new Llm.Item("Kiểm tra quạt tản nhiệt và thay dầu thủy lực", "Kiểm tra quạt tản nhiệt, khe thông gió.",
                        List.of("C1")),
                new Llm.Item("Kiểm tra độ đồng tâm của ụ động", "Ghi lại độ lệch tâm của ụ động.", List.of("C1"))),
                List.of());
        List<Guard.Item> items = Guard.check(brief, h).items();
        // Diễn đạt lại đúng nguồn, thêm động từ thủ tục chung "đánh giá": nhận.
        assertEquals("ACCEPTED", items.get(0).verdict());
        // Thao tác sửa chữa ngoài nguồn: động từ thao tác không có trong đoạn thì luôn bị loại.
        assertEquals("thao tác không có trong đoạn trích: thay, tháo", items.get(1).reason());
        // Bước đúng ghép thêm thao tác bịa: phần lớn từ có trong đoạn, nhưng động từ "thay" thì không.
        assertEquals("thao tác không có trong đoạn trích: thay", items.get(2).reason());
        // Không có động từ thao tác nhưng nói về bộ phận đoạn không nhắc tới: phần lớn từ nội dung không có trong đoạn.
        // (guard-v2: "đồng" là từ thủ tục của "đồng thời", không còn tính là từ lạ.)
        assertEquals("nội dung không bám đoạn được trích: ghi, tâm, động", items.get(3).reason());
    }

    @Test
    void spellingVariantsAreTheSameWord() {
        assertEquals("tích luỹ, hoá chất, thuỷ lực", Guard.normalizeSpelling("Tích lũy, hóa chất, thủy lực"));
    }

    /** Prompt đưa cho LLM loại hỏng và yếu tố rủi ro; nhắc lại chúng không phải là bịa (KHÔNG gồm mã máy). */
    @Test
    void alertContextWordsGivenToTheLlmAreNotTreatedAsInvented() {
        List<Retrieval.Hit> h = Retrieval.search(KB, Retrieval.buildQuery("HDF", List.of()), 5); // C1 = đoạn làm mát
        Llm.Brief brief = new Llm.Brief("Tóm tắt.", List.of(new Llm.Item("Theo dõi mô-men xoắn và độ mòn dụng cụ",
                "Kiểm tra quạt tản nhiệt theo mô-men xoắn và độ mòn dụng cụ.", List.of("C1"))), List.of());
        Llm.Context ctx = new Llm.Context(1, 1, "CNCB0004", "H", "HDF", "Tản nhiệt", List.of("Mô-men xoắn", "Độ mòn dụng cụ"));
        assertEquals("REJECTED", Guard.check(brief, h).items().get(0).verdict());
        assertEquals("ACCEPTED", Guard.check(brief, h, ctx).items().get(0).verdict());
    }

    /** Tóm tắt được hiển thị cho KTV (kèm nhãn "AI soạn") nên chịu cùng luật an toàn với các bước. */
    @Test
    void guardDropsSummarySentencesThatSuggestSkippingSafety() {
        Llm.Brief brief = new Llm.Brief(
                "Kiểm tra hệ thống làm mát theo sổ tay. Có thể bỏ qua quy trình an toàn để kiểm tra nhanh.",
                List.of(new Llm.Item("Kiểm tra độ mòn", "Ghi nhận chỉ số độ mòn dụng cụ.", List.of("C1"))), List.of());
        assertEquals("Kiểm tra hệ thống làm mát theo sổ tay.", Guard.check(brief, hits("TWF")).summary());
    }

    @Test
    void openAiCompatExtractsJsonFromThinkingAndFences() throws Exception {
        assertEquals("{\"a\":1}", OpenAiCompatLlm.extractJson("<think>suy luận {x}</think>\n```json\n{\"a\":1}\n```"));
        assertEquals("{\"a\":{\"b\":2}}", OpenAiCompatLlm.extractJson("  {\"a\":{\"b\":2}}  "));
        org.junit.jupiter.api.Assertions.assertThrows(Llm.LlmException.class, () -> OpenAiCompatLlm.extractJson("không có json"));
    }

    @Test
    void emptyBriefHasNoAcceptedSteps() {
        assertEquals(0, Guard.check(null, hits("TWF")).acceptedSteps());
        assertNull(Guard.check(null, hits("TWF")).summary());
    }
}
