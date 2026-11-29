package com.maintai.worker;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
            // Nguyên văn MAN-COOLING@1.0#S2.2 trong db/seed/mock_data.sql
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
        assertTrue(hits("TWF").get(0).coverage() > 0.238, "độ phủ phải vượt evidence_threshold của kb-demo-1");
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
        Llm.Brief brief = new Llm.Brief("Tóm tắt.", List.of(
                new Llm.Item("Kiểm tra độ mòn", "Ghi nhận chỉ số độ mòn dụng cụ.", List.of("[C1]")),
                new Llm.Item("Theo dõi mô-men", "Ghi nhận mô-men xoắn cùng tốc độ quay.", List.of(" c2 ")),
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
