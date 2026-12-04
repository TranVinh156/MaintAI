package com.maintai.worker;

import java.util.ArrayList;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Lưu nội dung brief đã qua {@link Guard} (bước 15), chạy dưới vai trò maintai_worker. Tách khỏi Guard để Guard chỉ
 * còn luật kiểm tra: phiên bản Guard ({@link Guard#VERSION}) đổi khi luật đổi, không đổi khi cách lưu đổi.
 */
final class BriefStore {
    public record Safety(long documentId, long chunkId) {}

    private BriefStore() {}

    /**
     * Nội dung do LLM sinh: ghi đủ phiên bản đã tạo ra nó (V012) để truy ngược được từ một brief về prompt, Guard,
     * model, digest, tham số sinh và cách truy xuất.
     */
    static long saveGenerated(JdbcTemplate jdbc, String cacheKey, String kbVersion, CopilotVersion copilot,
                              String retrievalVersion, String genParamsJson, Llm.Output out, Guard.Verdict v,
                              List<Retrieval.Hit> hits, List<Safety> safety, int generationMs) {
        Long contentId = jdbc.queryForObject("""
                INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, llm_provider, llm_model, summary,
                    tokens_in, tokens_out, generation_ms, copilot_version, retrieval_version, llm_model_digest, gen_params)
                VALUES (?, 'GENERATED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb) RETURNING id""", Long.class,
                cacheKey, kbVersion, copilot.promptVersion(), out.provider(), out.model(), v.summary(),
                out.tokensIn(), out.tokensOut(), generationMs, copilot.version(), retrievalVersion, copilot.digest(),
                genParamsJson);
        for (Retrieval.Hit h : hits) {
            jdbc.update("""
                    INSERT INTO brief_retrievals (content_id, kb_version, rank, document_id, chunk_id, bm25_score, vector_score, rrf_score)
                    VALUES (?,?,?,?,?,?,NULL,?)""",
                    contentId, kbVersion, h.rank(), h.chunk().documentId(), h.chunk().id(), h.bm25(), h.rrf());
        }
        saveItems(jdbc, contentId, v.items());
        saveSafety(jdbc, contentId, kbVersion, safety);
        return contentId;
    }

    static long saveStatic(JdbcTemplate jdbc, String cacheKey, String kbVersion, String summary, List<String> checklist,
                           String reason, List<Safety> safety) {
        List<Long> existing = jdbc.queryForList("SELECT id FROM brief_contents WHERE cache_key = ?", Long.class, cacheKey);
        if (!existing.isEmpty()) {
            return existing.get(0);
        }
        Long contentId = jdbc.queryForObject("""
                INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, summary)
                VALUES (?, 'STATIC_FALLBACK', ?, ?, ?) RETURNING id""", Long.class, cacheKey, kbVersion, Llm.PROMPT_VERSION, summary);
        List<Guard.Item> items = new ArrayList<>();
        for (String label : checklist) {
            items.add(new Guard.Item("STEP", Guard.TEMPLATE, label.replaceAll("\\.$", ""), label, List.of()));
        }
        items.add(new Guard.Item("UNCERTAINTY", Guard.SYSTEM, "Hướng dẫn chi tiết chưa sẵn sàng", reason, List.of()));
        saveItems(jdbc, contentId, items);
        saveSafety(jdbc, contentId, kbVersion, safety);
        return contentId;
    }

    private static void saveItems(JdbcTemplate jdbc, long contentId, List<Guard.Item> items) {
        int ordinal = 1;
        for (Guard.Item it : items) {
            Long itemId = jdbc.queryForObject("""
                    INSERT INTO brief_items (content_id, ordinal, kind, origin, title, body, guardrail_verdict, guardrail_reason)
                    VALUES (?,?,?,?,?,?,?,?) RETURNING id""", Long.class,
                    contentId, ordinal++, it.kind, it.origin, it.title, it.body.isEmpty() ? it.title : it.body, it.verdict,
                    it.reason);
            if ("ACCEPTED".equals(it.verdict)) {
                for (Long chunkId : it.chunkIds) {
                    jdbc.update("INSERT INTO brief_item_citations (brief_item_id, content_id, chunk_id) VALUES (?,?,?)",
                            itemId, contentId, chunkId);
                }
            }
        }
    }

    private static void saveSafety(JdbcTemplate jdbc, long contentId, String kbVersion, List<Safety> safety) {
        int ordinal = 1;
        for (Safety s : safety) {
            jdbc.update("INSERT INTO brief_safety_chunks (content_id, kb_version, ordinal, document_id, chunk_id) VALUES (?,?,?,?,?)",
                    contentId, kbVersion, ordinal++, s.documentId(), s.chunkId());
        }
    }
}
