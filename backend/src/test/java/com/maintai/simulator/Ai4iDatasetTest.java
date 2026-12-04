package com.maintai.simulator;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Simulator ghi rõ đang phát lại dataset nào (ml/data/datasets.json, Ch. 24). */
class Ai4iDatasetTest {
    static final Path AI4I = Path.of(System.getProperty("maintai.ai4i-path", "../ml/data/ai4i2020.csv"));

    @Test
    void registeredFileIsIdentifiedByContentHash() throws Exception {
        Ai4iDataset data = Ai4iDataset.load(AI4I);
        assertThat(data.datasetId()).isEqualTo("ai4i2020-" + data.sha256().substring(0, 8));
        assertThat(data.rows()).hasSize(10_000);
        assertThat(data.describe()).startsWith(data.datasetId());
    }

    @Test
    void copyWithChangedContentIsNotRegistered(@TempDir Path dir) throws Exception {
        Path copy = dir.resolve("ai4i2020.csv");
        Files.writeString(copy, Files.readString(AI4I).replaceFirst("\r?\n$", "") + "\n");
        Files.copy(AI4I.resolveSibling("datasets.json"), dir.resolve("datasets.json"));
        Ai4iDataset data = Ai4iDataset.load(copy);
        assertThat(data.datasetId()).isNull();
        assertThat(data.describe()).startsWith("CHƯA ĐĂNG KÝ");
    }
}
