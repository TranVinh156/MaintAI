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
    /**
     * Phiên bản cách truy xuất (truy vấn theo loại hỏng, BM25, độ phủ, RRF, top-k): vào khóa cache và cột
     * brief_contents.retrieval_version. CopilotVersionTest ghim mã băm của file này theo tên phiên bản.
     */
    public static final String VERSION = "retrieval-v2";
    static final int TOP_K = 5;

    /**
     * Truy vấn theo loại hỏng, viết bằng thuật ngữ bảo trì thông dụng (retrieval-v2). Bản v1 dùng đúng từ của bộ sổ tay
     * mẫu ("chênh lệch nhiệt độ quy trình và nhiệt độ khí"), nên trên sổ tay thật độ phủ chỉ 0,07 đến 0,15 dù xếp hạng
     * đúng. Đổi truy vấn thì chạy KbRetrievalEvalTest (kb/eval/retrieval.json) và hiệu chỉnh lại ngưỡng bằng chứng.
     */
    static final Map<String, String> FAILURE_QUERY = Map.of(
            "TWF", "mòn dao mòn dụng cụ cắt dao cùn mép cắt mài dao",
            "HDF", "tản nhiệt quá nhiệt làm mát dung dịch làm mát dầu cắt nhiệt tốc độ quay",
            "PWF", "công suất máy quay dao tốc độ dây đai puly nguồn điện",
            "OSF", "quá tải lực cắt lượng chạy dao chiều sâu cắt mòn dao rung");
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

    /**
     * Truy vấn = mô tả loại hỏng + các yếu tố rủi ro mô hình báo. Không rõ loại hỏng thì chỉ dùng yếu tố rủi ro: câu
     * mặc định kiểu "kiểm tra tổng quát thông số vận hành" (v1) khớp mọi đoạn, làm câu hỏi KB không trả lời được vẫn
     * vượt ngưỡng bằng chứng (ca âm trong kb/eval/retrieval.json).
     */
    public static String buildQuery(String failureType, List<String> causeLabels) {
        String base = FAILURE_QUERY.getOrDefault(failureType == null ? "" : failureType, "");
        return (base + " " + String.join(" ", causeLabels)).strip();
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
