package com.maintai.worker;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * RAG — truy xuất đoạn sổ tay liên quan (bước 12).
 *
 * <p>KB nhỏ (vài chục đoạn) nên xếp hạng trong bộ nhớ: BM25 trên unigram + bigram âm tiết tiếng Việt, kết hợp với
 * độ phủ thuật ngữ có trọng số IDF bằng Reciprocal Rank Fusion. Không cần chỉ mục vector (vector_score = NULL).
 * Độ phủ của đoạn tốt nhất được so với kb_versions.evidence_threshold: không đủ bằng chứng thì không gọi LLM.
 */
public final class Retrieval {
    static final Map<String, String> FAILURE_QUERY = Map.of(
            "TWF", "mòn dụng cụ độ mòn dụng cụ cắt mép cắt thay dụng cụ",
            "HDF", "tản nhiệt làm mát nhiệt độ quy trình nhiệt độ khí chênh lệch nhiệt độ tốc độ quay",
            "PWF", "công suất trục chính mô-men xoắn tốc độ quay động cơ dây đai",
            "OSF", "quá tải ứng suất tích luỹ mô-men xoắn mòn dụng cụ lượng ăn dao");
    private static final double K1 = 1.5;
    private static final double B = 0.75;
    private static final int RRF_K = 60;

    public record Chunk(long id, long documentId, String heading, String content, String docCode, String sectionCode) {}

    public record Hit(Chunk chunk, int rank, double bm25, double coverage, double rrf) {
        public String label() {
            return "C" + rank;
        }
    }

    private Retrieval() {}

    public static List<String> tokenize(String text) {
        String norm = Normalizer.normalize(text.toLowerCase(Locale.ROOT), Normalizer.Form.NFC);
        List<String> words = new ArrayList<>();
        for (String w : norm.split("[^\\p{L}\\p{N}_]+")) {
            if (w.length() >= 2 && !w.chars().allMatch(Character::isDigit)) {
                words.add(w);
            }
        }
        List<String> out = new ArrayList<>(words);
        for (int i = 0; i + 1 < words.size(); i++) {
            out.add(words.get(i) + "_" + words.get(i + 1));
        }
        return out;
    }

    public static String buildQuery(String failureType, List<String> causeLabels) {
        String base = FAILURE_QUERY.getOrDefault(failureType == null ? "" : failureType, "kiểm tra tổng quát thông số vận hành");
        return base + " " + String.join(" ", causeLabels);
    }

    public static List<Hit> search(List<Chunk> chunks, String query, int k) {
        if (chunks.isEmpty()) {
            return List.of();
        }
        List<List<String>> docs = chunks.stream().map(c -> tokenize(c.heading() + " " + c.content())).toList();
        int n = docs.size();
        double avgdl = docs.stream().mapToInt(List::size).average().orElse(1);
        Map<String, Integer> df = new HashMap<>();
        for (List<String> d : docs) {
            for (String t : new HashSet<>(d)) {
                df.merge(t, 1, Integer::sum);
            }
        }
        Map<String, Double> idf = new HashMap<>();
        df.forEach((t, c) -> idf.put(t, Math.log(1 + (n - c + 0.5) / (c + 0.5))));
        Set<String> qTerms = new LinkedHashSet<>(tokenize(query));
        double unseenIdf = Math.log(1 + (n + 0.5) / 0.5);
        double qWeight = qTerms.stream().mapToDouble(t -> idf.getOrDefault(t, unseenIdf)).sum();
        if (qWeight == 0) {
            qWeight = 1;
        }

        record Scored(Chunk c, double bm25, double cov) {}
        List<Scored> scored = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            List<String> d = docs.get(i);
            Map<String, Integer> tf = new HashMap<>();
            d.forEach(t -> tf.merge(t, 1, Integer::sum));
            double bm25 = 0;
            double covered = 0;
            for (String t : qTerms) {
                int f = tf.getOrDefault(t, 0);
                if (f > 0) {
                    bm25 += idf.get(t) * f * (K1 + 1) / (f + K1 * (1 - B + B * d.size() / avgdl));
                    covered += idf.get(t);
                }
            }
            scored.add(new Scored(chunks.get(i), bm25, covered / qWeight));
        }
        Map<Long, Integer> rankBm25 = new HashMap<>();
        Map<Long, Integer> rankCov = new HashMap<>();
        List<Scored> byBm25 = scored.stream().sorted(Comparator.comparingDouble(Scored::bm25).reversed()).toList();
        List<Scored> byCov = scored.stream().sorted(Comparator.comparingDouble(Scored::cov).reversed()).toList();
        for (int i = 0; i < n; i++) {
            rankBm25.put(byBm25.get(i).c().id(), i + 1);
            rankCov.put(byCov.get(i).c().id(), i + 1);
        }
        List<Scored> fused = scored.stream().sorted(Comparator.comparingDouble(
                (Scored s) -> 1.0 / (RRF_K + rankBm25.get(s.c().id())) + 1.0 / (RRF_K + rankCov.get(s.c().id()))).reversed()).toList();
        List<Hit> hits = new ArrayList<>();
        for (Scored s : fused) {
            if (hits.size() >= k || s.bm25() <= 0) {
                break;
            }
            double rrf = 1.0 / (RRF_K + rankBm25.get(s.c().id())) + 1.0 / (RRF_K + rankCov.get(s.c().id()));
            hits.add(new Hit(s.c(), hits.size() + 1, round6(s.bm25()), round6(s.cov()), round6(rrf)));
        }
        return hits;
    }

    private static double round6(double v) {
        return Math.round(v * 1e6) / 1e6;
    }
}
