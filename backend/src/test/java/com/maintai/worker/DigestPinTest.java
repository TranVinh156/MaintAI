package com.maintai.worker;

import static org.assertj.core.api.Assertions.assertThat;

import com.maintai.support.TestProps;
import org.junit.jupiter.api.Test;

/** LLM_MODEL_DIGEST (L2): chưa ghim thì chạy với mọi model, đã ghim thì chỉ chạy với đúng trọng số đã đánh giá. */
class DigestPinTest {
    static final String EVALUATED = "56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90";

    private static OutboxWorker worker(String pinned) throws Exception {
        return new OutboxWorker(null, null, null, TestProps.defaults().llmModelDigest(pinned).build(), "jdbc:none", "u", "p");
    }

    @Test
    void unpinnedAcceptsAnyModelEvenWithoutDigest() throws Exception {
        assertThat(worker("").digestAllowed(EVALUATED)).isTrue();
        assertThat(worker("").digestAllowed(null)).isTrue();
    }

    @Test
    void pinnedAcceptsOnlyTheSameWeights() throws Exception {
        assertThat(worker(EVALUATED).digestAllowed(EVALUATED)).isTrue();
        assertThat(worker(" sha256:" + EVALUATED + " ").digestAllowed(EVALUATED)).as("tiền tố sha256: và khoảng trắng").isTrue();
        assertThat(worker(EVALUATED).digestAllowed("0" + EVALUATED.substring(1))).isFalse();
        assertThat(worker(EVALUATED).digestAllowed(null)).as("server không cho biết digest thì không chứng minh được").isFalse();
    }

    @Test
    void copilotVersionOfDeployedConfigHasAPassingEvaluation() {
        // Cấu hình worker trong compose (Ollama qwen3.5:9b, LLM_REASONING_EFFORT=none) với trọng số đã đánh giá.
        CopilotVersion deployed = new CopilotVersion(Llm.PROMPT_VERSION, Guard.VERSION, "openai_compat", "qwen3.5:9b",
                EVALUATED, new OpenAiCompatLlm("http://llm:11434/v1", "qwen3.5:9b", "", 90, "none").params());
        assertThat(CopilotEvals.passed(deployed.version())).as(deployed.version()).isTrue();
    }
}
