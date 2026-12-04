package com.maintai.worker;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * Đánh giá truy xuất trên KB thật trong repo (G12; Chủ đề 3, "Retrieval quality": Recall@k trên bộ câu hỏi có gán nhãn).
 * Mỗi phiên bản KB khai báo ở kb/kb.json được chạy qua đúng {@link Retrieval} của worker với các ca ở
 * kb/eval/retrieval.json, theo ba nhóm:
 * <ul>
 *   <li>{@code viet-tay}, {@code canh-bao-thuc}: truy vấn như worker dựng ({@link Retrieval#buildQuery}) từ loại hỏng và
 *       yếu tố rủi ro. Là cổng CI: ca dương phải có đoạn đúng trong top-k và đoạn đầu có độ phủ không thấp hơn
 *       evidence_threshold (nếu thấp hơn, worker báo thiếu bằng chứng thay vì soạn hướng dẫn); ca âm có must_reject thì
 *       đoạn đầu phải dưới ngưỡng.</li>
 *   <li>{@code cau-hoi}: câu hỏi tự nhiên của kỹ thuật viên, chạy thẳng qua {@link Retrieval#search}. Worker không nhận
 *       câu hỏi tự do, nên nhóm này đo bộ truy xuất trên dạng câu hỏi của bộ đánh giá chung; cổng chỉ là mức sàn trong
 *       {@code floors} của file ca, để thay đổi Retrieval không làm tụt chất lượng.</li>
 * </ul>
 *
 * <p>Chỉ số mỗi nhóm (chỉ trên ca dương): Recall@1/3/k (tỉ lệ đoạn đúng lọt top, trung bình theo ca, kèm KTC 95%
 * bootstrap), Hit@1/k (có ít nhất một đoạn đúng), MRR@k, tỉ lệ đủ bằng chứng; ca âm: tỉ lệ bị chặn. Mốc so sánh là
 * xếp hạng ngẫu nhiên trên cùng số đoạn. Kết quả ghi vào kb/eval/results/retrieval-&lt;phiên bản&gt;.{json,md}, không có
 * dấu thời gian nên chỉ đổi khi KB, Retrieval hay bộ ca đổi: commit cùng thay đổi đó.
 *
 * <p>Đọc sổ tay theo đúng định dạng của kb/tools/kb_build.py; đoạn an toàn không tham gia truy xuất (worker lọc
 * NOT is_safety).
 */
class KbRetrievalEvalTest {
    static final Path KB = Path.of("..", "kb");
    static final Path RESULTS = KB.resolve("eval").resolve("results");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern DOC = Pattern.compile("# (MAN-[A-Z0-9-]+) ([0-9]+\\.[0-9]+) \\| (.+)");
    private static final Pattern SECTION = Pattern.compile("## (S[0-9.]+) \\| (.+)");
    private static final List<String> SETS = List.of("viet-tay", "canh-bao-thuc", "cau-hoi");
    private static final int BOOTSTRAP = 2000;

    record Section(String ref, String heading, String content, boolean safety) {}

    record Case(String id, String set, String query, List<String> relevant, boolean mustReject, int count, boolean question) {}

    record Outcome(Case c, List<String> got, double topCoverage) {
        int found(int k) {
            return (int) got.subList(0, Math.min(k, got.size())).stream().filter(c.relevant()::contains).count();
        }

        double recall(int k) {
            return (double) found(k) / c.relevant().size();
        }

        int firstRank() {
            for (int i = 0; i < got.size(); i++) {
                if (c.relevant().contains(got.get(i))) {
                    return i + 1;
                }
            }
            return 0;
        }
    }

    /** Đoạn của một sổ tay: tiêu đề mục, nội dung (bỏ dòng thuộc tính và ý chính), cờ an toàn. */
    static List<Section> parse(Path file) throws Exception {
        List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
        Matcher d = DOC.matcher(lines.get(0));
        assertThat(d.matches()).as(file + ": dòng đầu").isTrue();
        String doc = d.group(1) + "@" + d.group(2);
        List<Section> out = new ArrayList<>();
        String ref = null;
        String heading = null;
        StringBuilder body = new StringBuilder();
        boolean safety = false;
        boolean points = false;
        for (String raw : lines.subList(1, lines.size())) {
            String line = raw.strip();
            Matcher s = SECTION.matcher(line);
            if (s.matches()) {
                if (ref != null) {
                    out.add(new Section(ref, heading, body.toString().strip(), safety));
                }
                ref = doc + "#" + s.group(1);
                heading = s.group(2);
                body.setLength(0);
                safety = false;
                points = false;
            } else if (ref == null || line.isEmpty() || line.startsWith("Trang: ")) {
                continue;
            } else if (line.equals("An toàn: có")) {
                safety = true;
            } else if (line.equals("Ý chính:")) {
                points = true;
            } else if (!points) {
                body.append(line).append(' ');
            }
        }
        if (ref != null) {
            out.add(new Section(ref, heading, body.toString().strip(), safety));
        }
        return out;
    }

    /** Ca trong file: ca truy vấn kiểu worker lấy nhãn theo loại hỏng nếu không ghi relevant riêng. */
    static List<Case> cases(JsonNode eval) {
        List<Case> out = new ArrayList<>();
        for (JsonNode c : eval.path("cases")) {
            boolean question = c.has("question");
            String query;
            JsonNode rel = c.get("relevant");
            if (question) {
                query = c.path("question").asText();
            } else {
                List<String> causes = new ArrayList<>();
                c.path("causes").forEach(x -> causes.add(x.asText()));
                String ft = c.path("failure_type").asText();
                query = Retrieval.buildQuery(ft, causes);
                if (rel == null) {
                    rel = eval.path("relevant_by_failure_type").path(ft).get("relevant");
                }
            }
            assertThat(rel).as(c.path("id").asText() + ": thiếu nhãn relevant").isNotNull();
            List<String> relevant = new ArrayList<>();
            rel.forEach(x -> relevant.add(x.asText()));
            String set = c.path("set").asText();
            assertThat(SETS).as(c.path("id").asText() + ": nhóm").contains(set);
            out.add(new Case(c.path("id").asText(), set, query, relevant, c.path("must_reject").asBoolean(true),
                    c.path("count").asInt(1), question));
        }
        return out;
    }

    @Test
    void everyKbVersionFindsTheRightSectionsWithEnoughEvidence() throws Exception {
        Map<String, Section> sections = new LinkedHashMap<>();
        try (var files = Files.list(KB.resolve("manuals"))) {
            for (Path f : files.filter(p -> p.toString().endsWith(".md")).sorted().toList()) {
                parse(f).forEach(s -> sections.put(s.ref(), s));
            }
        }
        JsonNode eval = JSON.readTree(KB.resolve("eval").resolve("retrieval.json").toFile());
        int k = eval.path("k").asInt();
        List<Case> cases = cases(eval);
        List<String> failures = new ArrayList<>();
        StringBuilder console = new StringBuilder();
        for (JsonNode v : JSON.readTree(KB.resolve("kb.json").toFile()).path("versions")) {
            String name = v.path("name").asText();
            List<String> docs = new ArrayList<>();
            v.path("documents").forEach(x -> docs.add(x.asText()));
            double threshold = v.path("evidence_threshold").asDouble();
            List<Retrieval.Chunk> chunks = new ArrayList<>();
            Map<Long, String> refOf = new LinkedHashMap<>();
            long id = 1;
            for (Section s : sections.values()) {
                if (docs.contains(docOf(s.ref())) && !s.safety()) {
                    chunks.add(new Retrieval.Chunk(id, 1, s.heading(), s.content(), s.ref(), s.ref()));
                    refOf.put(id++, s.ref());
                }
            }
            List<Outcome> outcomes = new ArrayList<>();
            for (Case c : cases) {
                if (!c.relevant().stream().allMatch(r -> docs.contains(docOf(r)))) {
                    continue; // phiên bản này không chứa tài liệu của ca
                }
                assertThat(refOf.values()).as(c.id() + ": nhãn phải là đoạn truy xuất được (không phải đoạn an toàn)")
                        .containsAll(c.relevant());
                List<Retrieval.Hit> hits = Retrieval.search(chunks, c.query(), k);
                Outcome o = new Outcome(c, hits.stream().map(h -> refOf.get(h.chunk().id())).toList(),
                        hits.isEmpty() ? 0 : hits.get(0).coverage());
                outcomes.add(o);
                if (c.question()) {
                    continue; // nhóm câu hỏi: chỉ có mức sàn tổng hợp
                }
                if (c.relevant().isEmpty()) {
                    if (o.topCoverage() >= threshold && c.mustReject()) {
                        failures.add(String.format(Locale.ROOT, "%s/%s: ca âm có độ phủ %.3f >= ngưỡng %.3f, worker sẽ soạn từ đoạn không liên quan",
                                name, c.id(), o.topCoverage(), threshold));
                    }
                    continue;
                }
                if (o.firstRank() == 0) {
                    failures.add(name + "/" + c.id() + ": không đoạn đúng nào trong top-" + k);
                }
                if (o.topCoverage() < threshold) {
                    failures.add(String.format(Locale.ROOT, "%s/%s: độ phủ %.3f < ngưỡng %.3f, worker sẽ báo thiếu bằng chứng",
                            name, c.id(), o.topCoverage(), threshold));
                }
            }
            Map<String, Map<String, Object>> metrics = new LinkedHashMap<>();
            for (String set : SETS) {
                List<Outcome> in = outcomes.stream().filter(o -> o.c().set().equals(set)).toList();
                if (!in.isEmpty()) {
                    metrics.put(set, metrics(in, k, chunks.size(), threshold));
                }
            }
            JsonNode floors = eval.path("floors");
            floors.fieldNames().forEachRemaining(set -> floors.get(set).fieldNames().forEachRemaining(metric -> {
                double floor = floors.get(set).get(metric).asDouble();
                Object got = metrics.getOrDefault(set, Map.of()).get(metric);
                if (!(got instanceof Double value) || value < floor) {
                    failures.add(String.format(Locale.ROOT, "%s/%s: %s = %s dưới mức sàn %.3f", name, set, metric, got, floor));
                }
            }));
            String md = markdown(name, v, k, chunks.size(), threshold, metrics, outcomes);
            write(name, v, k, chunks.size(), threshold, metrics, outcomes, md);
            console.append(md);
        }
        System.out.print(console);
        assertThat(failures).as(console.toString()).isEmpty();
    }

    // ------------------------------------------------------------------ chỉ số

    static Map<String, Object> metrics(List<Outcome> in, int k, int n, double threshold) {
        List<Outcome> pos = in.stream().filter(o -> !o.c().relevant().isEmpty()).toList();
        List<Outcome> neg = in.stream().filter(o -> o.c().relevant().isEmpty()).toList();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("positives", pos.size());
        m.put("negatives", neg.size());
        if (!pos.isEmpty()) {
            double[] recallK = pos.stream().mapToDouble(o -> o.recall(k)).toArray();
            m.put("recall_at_1", r3(mean(pos.stream().mapToDouble(o -> o.recall(1)).toArray())));
            m.put("recall_at_3", r3(mean(pos.stream().mapToDouble(o -> o.recall(3)).toArray())));
            m.put("recall_at_k", r3(mean(recallK)));
            double[] ci = bootstrap(recallK);
            m.put("recall_at_k_ci95", List.of(r3(ci[0]), r3(ci[1])));
            m.put("hit_at_1", r3(pos.stream().filter(o -> o.found(1) > 0).count() / (double) pos.size()));
            m.put("hit_at_k", r3(pos.stream().filter(o -> o.found(k) > 0).count() / (double) pos.size()));
            m.put("mrr", r3(mean(pos.stream().mapToDouble(o -> o.firstRank() == 0 ? 0 : 1.0 / o.firstRank()).toArray())));
            m.put("enough_evidence", r3(pos.stream().filter(o -> o.topCoverage() >= threshold).count() / (double) pos.size()));
            if (pos.stream().anyMatch(o -> o.c().count() > 1)) {
                double w = pos.stream().mapToDouble(o -> o.c().count()).sum();
                m.put("alerts", (int) w);
                m.put("recall_at_k_weighted", r3(pos.stream().mapToDouble(o -> o.c().count() * o.recall(k)).sum() / w));
            }
            // Xếp hạng ngẫu nhiên trên n đoạn: kỳ vọng Recall@k = k/n; Hit@k = 1 - C(n-r, k)/C(n, k).
            m.put("random_recall_at_k", r3(Math.min(k, n) / (double) n));
            m.put("random_hit_at_k", r3(mean(pos.stream().mapToDouble(o -> 1 - missAll(n, o.c().relevant().size(), k)).toArray())));
            m.put("min_positive_coverage", r3(pos.stream().mapToDouble(Outcome::topCoverage).min().orElse(0)));
        }
        if (!neg.isEmpty()) {
            m.put("negatives_rejected", r3(neg.stream().filter(o -> o.topCoverage() < threshold).count() / (double) neg.size()));
            m.put("max_negative_coverage", r3(neg.stream().mapToDouble(Outcome::topCoverage).max().orElse(0)));
        }
        return m;
    }

    /** Xác suất k đoạn chọn ngẫu nhiên trong n đoạn không trúng đoạn nào trong r đoạn đúng. */
    static double missAll(int n, int r, int k) {
        double p = 1;
        for (int i = 0; i < Math.min(k, n); i++) {
            p *= Math.max(0, n - r - i) / (double) (n - i);
        }
        return p;
    }

    /** KTC 95% percentile bootstrap của trung bình, seed cố định để kết quả tái lập được. */
    static double[] bootstrap(double[] x) {
        Random rnd = new Random(42);
        double[] means = new double[BOOTSTRAP];
        for (int b = 0; b < BOOTSTRAP; b++) {
            double s = 0;
            for (int i = 0; i < x.length; i++) {
                s += x[rnd.nextInt(x.length)];
            }
            means[b] = s / x.length;
        }
        Arrays.sort(means);
        return new double[] {means[(int) (0.025 * BOOTSTRAP)], means[(int) (0.975 * BOOTSTRAP) - 1]};
    }

    static double mean(double[] x) {
        return Arrays.stream(x).average().orElse(0);
    }

    static double r3(double x) {
        return Math.round(x * 1000) / 1000.0;
    }

    static String docOf(String ref) {
        return ref.substring(0, ref.indexOf('#'));
    }

    /** "MAN-MILLING@1.0#S1" -> "MILLING S1". */
    static String shortRef(String ref) {
        return ref.replaceFirst("^MAN-", "").replaceFirst("@[0-9.]+#", " ");
    }

    // ------------------------------------------------------------------ báo cáo

    static String markdown(String name, JsonNode v, int k, int n, double threshold, Map<String, Map<String, Object>> metrics,
                           List<Outcome> outcomes) {
        StringBuilder md = new StringBuilder();
        md.append("# Đánh giá truy xuất: KB `").append(name).append("`\n\n");
        md.append("Sinh bởi `KbRetrievalEvalTest` từ `kb/eval/retrieval.json`; không sửa tay. ");
        md.append(String.format(Locale.ROOT, "%s, k = %d, %d đoạn truy xuất được (không tính đoạn an toàn), ngưỡng bằng chứng %.2f. ",
                Retrieval.VERSION, k, n, threshold));
        md.append("Tài liệu: ").append(String.join(", ", docsOf(v))).append(".\n\n");
        md.append("| Nhóm | Ca dương | Hit@1 | Recall@3 | Recall@").append(k).append(" (KTC 95%) | Hit@").append(k)
                .append(" | MRR | Đủ bằng chứng | Ca âm bị chặn | Ngẫu nhiên: Recall@").append(k).append(" / Hit@").append(k).append(" |\n");
        md.append("|---|---|---|---|---|---|---|---|---|---|\n");
        metrics.forEach((set, m) -> {
            md.append("| ").append(set).append(" | ").append(m.get("positives"));
            if (m.containsKey("recall_at_k")) {
                List<?> ci = (List<?>) m.get("recall_at_k_ci95");
                md.append(" | ").append(f(m.get("hit_at_1"))).append(" | ").append(f(m.get("recall_at_3")))
                        .append(" | **").append(f(m.get("recall_at_k"))).append("** (").append(f(ci.get(0))).append("–").append(f(ci.get(1))).append(")")
                        .append(" | ").append(f(m.get("hit_at_k"))).append(" | ").append(f(m.get("mrr")))
                        .append(" | ").append(f(m.get("enough_evidence")));
            } else {
                md.append(" | – | – | – | – | – | –");
            }
            md.append(" | ").append(m.containsKey("negatives_rejected")
                    ? m.get("negatives") + " ca, " + f(m.get("negatives_rejected")) : "–");
            md.append(" | ").append(m.containsKey("random_recall_at_k")
                    ? f(m.get("random_recall_at_k")) + " / " + f(m.get("random_hit_at_k")) : "–").append(" |\n");
        });
        metrics.forEach((set, m) -> {
            if (m.containsKey("recall_at_k_weighted")) {
                md.append(String.format(Locale.ROOT, "\nNhóm %s, trọng số theo số cảnh báo có tổ hợp đó (%s cảnh báo): Recall@%d = %s.\n",
                        set, m.get("alerts"), k, f(m.get("recall_at_k_weighted"))));
            }
        });
        md.append("\n## Từng ca\n\n| Nhóm | Ca | Đoạn đúng | Top-").append(k)
                .append(" (đoạn đúng in đậm) | Hạng đúng đầu tiên | Recall@").append(k).append(" | Độ phủ đoạn đầu |\n");
        md.append("|---|---|---|---|---|---|---|\n");
        for (Outcome o : outcomes) {
            List<String> rel = o.c().relevant();
            md.append("| ").append(o.c().set()).append(" | ").append(o.c().id())
                    .append(" | ").append(rel.isEmpty() ? "(ca âm)" : String.join(", ", rel.stream().map(KbRetrievalEvalTest::shortRef).toList()))
                    .append(" | ").append(String.join(", ", o.got().stream()
                            .map(g -> rel.contains(g) ? "**" + shortRef(g) + "**" : shortRef(g)).toList()))
                    .append(" | ").append(rel.isEmpty() ? "–" : o.firstRank() == 0 ? "không có" : String.valueOf(o.firstRank()))
                    .append(" | ").append(rel.isEmpty() ? "–" : f(r3(o.recall(k))))
                    .append(String.format(Locale.ROOT, " | %.3f%s |\n", o.topCoverage(),
                            o.topCoverage() < threshold ? " (dưới ngưỡng)" : ""));
        }
        return md.toString();
    }

    static List<String> docsOf(JsonNode v) {
        List<String> docs = new ArrayList<>();
        v.path("documents").forEach(x -> docs.add(x.asText()));
        return docs;
    }

    static String f(Object x) {
        return String.format(Locale.ROOT, "%.3f", ((Number) x).doubleValue());
    }

    static void write(String name, JsonNode v, int k, int n, double threshold, Map<String, Map<String, Object>> metrics,
                      List<Outcome> outcomes, String md) throws Exception {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kb_version", name);
        out.put("documents", docsOf(v));
        out.put("retrieval_version", Retrieval.VERSION);
        out.put("k", k);
        out.put("retrievable_chunks", n);
        out.put("evidence_threshold", threshold);
        out.put("metrics", metrics);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Outcome o : outcomes) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("set", o.c().set());
            r.put("id", o.c().id());
            r.put("query", o.c().query());
            r.put("relevant", o.c().relevant());
            r.put("top", o.got());
            r.put("first_relevant_rank", o.c().relevant().isEmpty() ? null : o.firstRank());
            r.put("recall_at_k", o.c().relevant().isEmpty() ? null : r3(o.recall(k)));
            r.put("top_coverage", o.topCoverage());
            rows.add(r);
        }
        out.put("cases", rows);
        Files.createDirectories(RESULTS);
        Files.writeString(RESULTS.resolve("retrieval-" + name + ".json"),
                JSON.writerWithDefaultPrettyPrinter().writeValueAsString(out).replace("\r\n", "\n") + "\n", StandardCharsets.UTF_8);
        Files.writeString(RESULTS.resolve("retrieval-" + name + ".md"), md, StandardCharsets.UTF_8);
    }
}
