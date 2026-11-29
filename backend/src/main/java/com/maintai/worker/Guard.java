package com.maintai.worker;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Guard — kiểm soát đầu ra LLM (bước 14) và lưu checklist đạt kiểm tra vào DB (bước 15).
 *
 * <p>Theo phần "Lý giải" của thiết kế: LLM là thành phần duy nhất có thể sai mà không kiểm chứng được, nên:
 * <ul>
 *   <li>Output check: mỗi bước có trích dẫn nằm trong top-k; không có con số ngoài đoạn được trích; không khẳng
 *       định nguyên nhân; không gợi ý thao tác bỏ qua an toàn.</li>
 *   <li>Thêm chỉ dẫn an toàn bắt buộc NGUYÊN VĂN từ sổ tay (LLM không sinh phần này).</li>
 *   <li>Bắt buộc có mục "Điều chưa chắc chắn"; thiếu thì Guard tự thêm.</li>
 *   <li>Timeout / lỗi / không còn bước nào đạt: checklist tĩnh (STATIC_FALLBACK) — xử lý ở {@link OutboxWorker}.</li>
 * </ul>
 * DB là lớp chặn cuối: FK tổ hợp không cho trích dẫn ngoài top-k hay khối an toàn lấy từ đoạn thường.
 */
public final class Guard {
    static final int MAX_STEPS = 8;
    static final int MAX_LEN = 600;
    private static final Pattern NUM = Pattern.compile("\\d+(?:[.,]\\d+)?");
    private static final Pattern ASSERTIVE = Pattern.compile("chắc chắn|nguyên nhân (?:là|chính)|đã xác định|khẳng định|100\\s*%",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern UNSAFE = Pattern.compile(
            "bỏ qua|vô hiệu ho[áa]|không cần (?:ngắt|khoá|khóa|tắt)|tháo .{0,20}bảo vệ|bypass|override",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    static final String[] DEFAULT_UNCERTAINTY = {"Nguyên nhân chưa được xác nhận",
            "Hệ thống chỉ ước lượng nguy cơ từ dữ liệu cảm biến; kết luận cuối cùng dựa trên kiểm tra thực tế."};

    /** Ai viết nội dung mục (brief_items.origin, V009) — giao diện dựa vào đây để đánh dấu đoạn do LLM sinh. */
    public static final String LLM = "LLM";
    public static final String TEMPLATE = "TEMPLATE";
    public static final String SYSTEM = "SYSTEM";

    public static final class Item {
        final String kind; // STEP | UNCERTAINTY
        final String origin; // LLM | TEMPLATE | SYSTEM
        final String title;
        final String body;
        final List<Long> chunkIds;
        String verdict = "ACCEPTED";
        String reason;

        Item(String kind, String origin, String title, String body, List<Long> chunkIds) {
            this.kind = kind;
            this.origin = origin;
            this.title = title;
            this.body = body;
            this.chunkIds = chunkIds;
        }

        public String verdict() {
            return verdict;
        }

        public String reason() {
            return reason;
        }

        public String kind() {
            return kind;
        }

        public String origin() {
            return origin;
        }

        public String title() {
            return title;
        }

        void reject(String why) {
            verdict = "REJECTED";
            reason = why;
        }
    }

    public record Verdict(String summary, List<Item> items) {
        public long acceptedSteps() {
            return items.stream().filter(i -> "STEP".equals(i.kind) && "ACCEPTED".equals(i.verdict)).count();
        }
    }

    private Guard() {}

    /**
     * "[C1]" / " c1 " -> "C1". Prompt viết nhãn dạng "[C1]" nên model (đã gặp với qwen3.5 qua Ollama) hay chép cả ngoặc
     * vào citations; không chuẩn hoá thì mọi bước bị loại vì "không có trích dẫn hợp lệ". Nhãn vẫn phải nằm trong top-k.
     */
    static String label(String raw) {
        return raw == null ? "" : raw.replaceAll("[\\[\\]\\s]", "").toUpperCase(java.util.Locale.ROOT);
    }

    static Set<String> numbers(String text) {
        Set<String> out = new HashSet<>();
        Matcher m = NUM.matcher(text == null ? "" : text);
        while (m.find()) {
            out.add(m.group().replace(',', '.'));
        }
        return out;
    }

    private static String clean(String s) {
        String c = s == null ? "" : s.replaceAll("\\s+", " ").trim();
        return c.length() > MAX_LEN ? c.substring(0, MAX_LEN) : c;
    }

    public static Verdict check(Llm.Brief brief, List<Retrieval.Hit> hits) {
        if (brief == null || brief.steps() == null) {
            return new Verdict(null, List.of());
        }
        Map<String, Retrieval.Hit> byLabel = new LinkedHashMap<>();
        hits.forEach(h -> byLabel.put(h.label(), h));
        Set<String> allNumbers = numbers(hits.stream().map(h -> h.chunk().heading() + " " + h.chunk().content())
                .collect(Collectors.joining(" ")));

        List<Item> items = new ArrayList<>();
        brief.steps().stream().limit(MAX_STEPS).forEach(s -> items.add(review("STEP", s, byLabel)));
        List<Item> unc = new ArrayList<>();
        if (brief.uncertainties() != null) {
            brief.uncertainties().stream().limit(3).forEach(u -> unc.add(review("UNCERTAINTY", u, byLabel)));
        }
        if (unc.stream().noneMatch(u -> "ACCEPTED".equals(u.verdict))) {
            unc.add(new Item("UNCERTAINTY", SYSTEM, DEFAULT_UNCERTAINTY[0], DEFAULT_UNCERTAINTY[1], List.of()));
        }
        items.addAll(unc);

        // Tóm tắt: bỏ câu có con số lạ hoặc câu khẳng định (lỗ hổng đã ghi trong báo cáo: số trong tóm tắt).
        List<String> kept = new ArrayList<>();
        for (String sentence : clean(brief.summary()).split("(?<=[.!?])\\s+")) {
            Set<String> stray = numbers(sentence);
            stray.removeAll(allNumbers);
            if (!sentence.isBlank() && !ASSERTIVE.matcher(sentence).find() && stray.isEmpty()) {
                kept.add(sentence);
            }
        }
        return new Verdict(kept.isEmpty() ? null : String.join(" ", kept), items);
    }

    private static Item review(String kind, Llm.Item raw, Map<String, Retrieval.Hit> byLabel) {
        String title = clean(raw == null ? null : raw.title());
        String body = clean(raw == null ? null : raw.body());
        List<String> labels = raw == null || raw.citations() == null ? List.of()
                : raw.citations().stream().map(Guard::label).toList();
        List<Retrieval.Hit> valid = labels.stream().filter(byLabel::containsKey).map(byLabel::get).distinct().toList();
        Item item = new Item(kind, LLM, title.isEmpty() ? "(không tiêu đề)" : title, body,
                new ArrayList<>(new LinkedHashSet<>(valid.stream().map(h -> h.chunk().id()).toList())));
        String text = title + " " + body;
        if (title.isEmpty() || body.isEmpty()) {
            item.reject("thiếu tiêu đề hoặc nội dung");
        } else if ("STEP".equals(kind) && valid.isEmpty()) {
            item.reject("không có trích dẫn hợp lệ trong top-k");
        } else if (!labels.isEmpty() && labels.stream().anyMatch(l -> !byLabel.containsKey(l))) {
            item.reject("trích dẫn đoạn không có trong top-k");
        } else if (UNSAFE.matcher(text).find()) {
            item.reject("gợi ý thao tác bỏ qua an toàn");
        } else if (ASSERTIVE.matcher(text).find()) {
            item.reject("khẳng định nguyên nhân chắc chắn");
        } else {
            Set<String> source = numbers(valid.stream().map(h -> h.chunk().heading() + " " + h.chunk().content())
                    .collect(Collectors.joining(" ")));
            Set<String> stray = numbers(text);
            stray.removeAll(source);
            if (!stray.isEmpty()) {
                item.reject("con số không có trong đoạn trích: " + String.join(", ", stray.stream().sorted().toList()));
            }
        }
        return item;
    }

    // ------------------------------------------------------------------ lưu (vai trò maintai_worker)
    public record Safety(long documentId, long chunkId) {}

    public static long saveGenerated(JdbcTemplate jdbc, String cacheKey, String kbVersion, Llm.Output out, Verdict v,
                                     List<Retrieval.Hit> hits, List<Safety> safety, int generationMs) {
        Long contentId = jdbc.queryForObject("""
                INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, llm_provider, llm_model, summary,
                    tokens_in, tokens_out, generation_ms)
                VALUES (?, 'GENERATED', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id""", Long.class,
                cacheKey, kbVersion, Llm.PROMPT_VERSION, out.provider(), out.model(), v.summary(),
                out.tokensIn(), out.tokensOut(), generationMs);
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

    public static long saveStatic(JdbcTemplate jdbc, String cacheKey, String kbVersion, String summary, List<String> checklist,
                                  String reason, List<Safety> safety) {
        List<Long> existing = jdbc.queryForList("SELECT id FROM brief_contents WHERE cache_key = ?", Long.class, cacheKey);
        if (!existing.isEmpty()) {
            return existing.get(0);
        }
        Long contentId = jdbc.queryForObject("""
                INSERT INTO brief_contents (cache_key, kind, kb_version, prompt_version, summary)
                VALUES (?, 'STATIC_FALLBACK', ?, ?, ?) RETURNING id""", Long.class, cacheKey, kbVersion, Llm.PROMPT_VERSION, summary);
        List<Item> items = new ArrayList<>();
        for (String label : checklist) {
            items.add(new Item("STEP", TEMPLATE, label.replaceAll("\\.$", ""), label, List.of()));
        }
        items.add(new Item("UNCERTAINTY", SYSTEM, "Hướng dẫn chi tiết chưa sẵn sàng", reason, List.of()));
        saveItems(jdbc, contentId, items);
        saveSafety(jdbc, contentId, kbVersion, safety);
        return contentId;
    }

    private static void saveItems(JdbcTemplate jdbc, long contentId, List<Item> items) {
        int ordinal = 1;
        for (Item it : items) {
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
