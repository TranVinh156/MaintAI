package com.maintai.worker;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Phiên bản Copilot (Ch. 24, L1–L4 của kế hoạch versioning): tên phiên bản phải đổi khi nội dung đổi, và cấu hình
 * prompt + Guard hiện tại phải có kết quả đánh giá LLM đạt đã commit.
 *
 * <p>Ba tên đặt tay — {@link Llm#PROMPT_VERSION}, {@link Guard#VERSION}, {@link Retrieval#VERSION} — được ghim với mã
 * băm nội dung bên dưới. Sửa prompt, schema, luật Guard hay cách truy xuất mà không đổi tên thì test đỏ: nếu không,
 * nội dung cũ trong cache vẫn được phục vụ như thể sinh bởi cấu hình mới. Khi test đỏ: đổi tên phiên bản, thêm dòng
 * tên mới với mã băm test in ra; đổi prompt hoặc Guard thì chạy lại LlmEvalTest với LLM thật và commit kết quả.
 */
class CopilotVersionTest {
    static final Map<String, String> PROMPT_SHA = Map.of(
            "brief-v2", "40f9fe1d5785debd291df2f98e616bf85d98e75d98d2dd90bc73ce97379bbaea",
            "brief-v3", "62f5aa58530b2508ca1a0dca4ad93daf465a44f07f2a4fb9e54a701f09bd0cc8");
    static final Map<String, String> GUARD_SHA = Map.of(
            "guard-v1", "021dc4065ad65cf6e25a5696afa96d7ec55e7e25f065fd057ad550b327ee0c94",
            "guard-v2", "591460437e593e4ea0c621f91c4aebb8ecec5981d039c8a5003a23b2a7801c1b");
    static final Map<String, String> RETRIEVAL_SHA = Map.of(
            "retrieval-v1", "56528ca65954be8a33f41a7a232bcfd0134cf12a55277d9874cf6ffa501f873b",
            "retrieval-v2", "f48445d00bce2cb71ea3dbfc0dce4b1a513962e304616cf0cdb4a2a2cc579466");

    static final Path WORKER_SRC = Path.of("src", "main", "java", "com", "maintai", "worker");
    static final Path CASES = Path.of("src", "test", "resources", "llm-eval", "cases.json");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ObjectMapper CANONICAL = new ObjectMapper().configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    /** Nội dung gửi cho LLM với một cảnh báo cố định: system prompt, user prompt dựng ra, JSON schema. */
    static String promptSha() throws Exception {
        Llm.Context ctx = new Llm.Context(1, 2, "CNCA0001", "M", "HDF", "Tản nhiệt", List.of("Nhiệt độ", "Tốc độ quay"));
        List<Retrieval.Hit> hits = List.of(
                new Retrieval.Hit(new Retrieval.Chunk(10, 20, "Tản nhiệt", "Kiểm tra quạt làm mát.", "MAN-X", "S1"), 1, 1, 1, 1),
                new Retrieval.Hit(new Retrieval.Chunk(11, 20, "Ghi nhận", "Ghi nhiệt độ quy trình.", "MAN-X", "S2"), 2, 1, 1, 1));
        return CopilotVersion.sha256(Llm.SYSTEM_PROMPT + "\u0000" + Llm.userPrompt(ctx, hits) + "\u0000"
                + CANONICAL.writeValueAsString(OpenAiCompatLlm.OUTPUT_SCHEMA));
    }

    /** Mã băm mã nguồn, bỏ khác biệt CRLF/LF giữa bản checkout Windows và CI. */
    static String sourceSha(String file) throws Exception {
        return CopilotVersion.sha256(Files.readString(WORKER_SRC.resolve(file), StandardCharsets.UTF_8).replace("\r\n", "\n"));
    }

    @Test
    void promptChangeRequiresNewPromptVersion() throws Exception {
        assertThat(promptSha()).as("prompt, user prompt hoặc schema đã đổi: đổi Llm.PROMPT_VERSION và ghim mã băm mới, "
                + "rồi chạy lại LlmEvalTest").isEqualTo(PROMPT_SHA.get(Llm.PROMPT_VERSION));
    }

    @Test
    void guardChangeRequiresNewGuardVersion() throws Exception {
        assertThat(sourceSha("Guard.java")).as("Guard.java đã đổi: đổi Guard.VERSION và ghim mã băm mới, rồi chạy lại "
                + "LlmEvalTest").isEqualTo(GUARD_SHA.get(Guard.VERSION));
    }

    @Test
    void retrievalChangeRequiresNewRetrievalVersion() throws Exception {
        assertThat(sourceSha("Retrieval.java")).as("Retrieval.java đã đổi: đổi Retrieval.VERSION và ghim mã băm mới")
                .isEqualTo(RETRIEVAL_SHA.get(Retrieval.VERSION));
    }

    @Test
    void versionChangesWithEveryComponent() {
        CopilotVersion base = new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b", "abc", Map.of("temperature", 0.2));
        assertThat(base.version()).matches("copilot-[0-9a-f]{8}")
                .isEqualTo(new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b", "abc", Map.of("temperature", 0.2)).version());
        List<CopilotVersion> changed = List.of(
                new CopilotVersion("p2", "g", "openai_compat", "qwen3.5:9b", "abc", Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g2", "openai_compat", "qwen3.5:9b", "abc", Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g", "anthropic", "qwen3.5:9b", "abc", Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b-q8", "abc", Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b", "abd", Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b", null, Map.of("temperature", 0.2)),
                new CopilotVersion("p", "g", "openai_compat", "qwen3.5:9b", "abc", Map.of("temperature", 0.3)));
        changed.forEach(c -> assertThat(c.version()).isNotEqualTo(base.version()));
    }

    static List<JsonNode> results() throws Exception {
        List<JsonNode> out = new ArrayList<>();
        Path dir = Path.of("src", "main", "resources").resolve(CopilotEvals.DIR);
        if (Files.isDirectory(dir)) {
            try (Stream<Path> files = Files.list(dir)) {
                for (Path f : files.filter(p -> p.toString().endsWith(".json")).sorted().toList()) {
                    JsonNode r = JSON.readTree(f.toFile());
                    assertThat(f.getFileName().toString()).isEqualTo(r.path("copilot_version").asText() + ".json");
                    out.add(r);
                }
            }
        }
        return out;
    }

    @Test
    void storedResultsAreNamedByTheirConfiguration() throws Exception {
        for (JsonNode r : results()) {
            JsonNode c = r.path("config");
            CopilotVersion v = new CopilotVersion(c.path("prompt_version").asText(), c.path("guard_version").asText(),
                    c.path("provider").asText(), c.path("model").asText(), c.path("digest").isNull() ? null
                    : c.path("digest").asText(), JSON.convertValue(c.path("params"), Map.class));
            assertThat(v.version()).as("tên file kết quả phải là phiên bản của cấu hình ghi trong file")
                    .isEqualTo(r.path("copilot_version").asText());
        }
    }

    @Test
    void currentPromptAndGuardHaveAPassingEvaluation() throws Exception {
        String cases = LlmEvalTest.casesSha256(Files.readAllBytes(CASES));
        List<String> seen = new ArrayList<>();
        boolean found = false;
        for (JsonNode r : results()) {
            JsonNode c = r.path("config");
            JsonNode e = r.path("eval");
            seen.add(r.path("copilot_version").asText() + " " + c.path("prompt_version").asText() + "/"
                    + c.path("guard_version").asText() + " passed=" + r.path("passed").asBoolean());
            found |= r.path("passed").asBoolean(false)
                    && Llm.PROMPT_VERSION.equals(c.path("prompt_version").asText())
                    && Guard.VERSION.equals(c.path("guard_version").asText())
                    && cases.equals(e.path("cases_sha256").asText())
                    && e.path("min_accept").asDouble() >= LlmEvalTest.DEFAULT_MIN_ACCEPT
                    && e.path("max_median_s").asDouble() <= LlmEvalTest.DEFAULT_MAX_MEDIAN_S
                    && e.path("runs_per_normal_case").asInt() >= LlmEvalTest.DEFAULT_RUNS;
        }
        assertThat(found).as("chưa có kết quả LlmEvalTest đạt (ngưỡng mặc định, bộ ca hiện tại) cho %s + %s; có: %s. "
                + "Chạy bash backend/scripts/test.sh llm rồi commit file trong src/main/resources/llm-eval/results/",
                Llm.PROMPT_VERSION, Guard.VERSION, seen).isTrue();
    }
}
