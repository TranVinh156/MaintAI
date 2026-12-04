package com.maintai.simulator;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Đọc ml/data/ai4i2020.csv. Cột nhãn (Machine failure, TWF…RNF) CHỈ dùng để chọn kịch bản phát lại,
 * không bao giờ nằm trong {@link Row#values()} gửi đi.
 *
 * <p>Mã băm nguyên byte của file được tra trong {@code datasets.json} cùng thư mục (ml/src/datasets.py) để log ghi rõ
 * đang phát lại dataset nào; file chưa đăng ký vẫn chạy được nhưng log cảnh báo.
 */
public final class Ai4iDataset {

    public record Row(int udi, String type, Map<String, Object> values, boolean failed, Map<String, Boolean> labels) {}

    private static final String[][] MAP = {
            {"Air temperature [K]", "airTemperatureK", "d"}, {"Process temperature [K]", "processTemperatureK", "d"},
            {"Rotational speed [rpm]", "rotationalSpeedRpm", "i"}, {"Torque [Nm]", "torqueNm", "d"},
            {"Tool wear [min]", "toolWearMin", "i"}};
    public static final String[] FAILURE_TYPES = {"TWF", "HDF", "PWF", "OSF"};

    private final List<Row> rows;
    private final String sha256;
    private final String datasetId;

    private Ai4iDataset(List<Row> rows, String sha256, String datasetId) {
        this.rows = rows;
        this.sha256 = sha256;
        this.datasetId = datasetId;
    }

    public String sha256() {
        return sha256;
    }

    /** dataset_id trong datasets.json, null nếu file chưa đăng ký. */
    public String datasetId() {
        return datasetId;
    }

    public String describe() {
        return (datasetId == null ? "CHƯA ĐĂNG KÝ" : datasetId) + " (sha256 " + sha256.substring(0, 12) + "…, " + rows.size()
                + " dòng)";
    }

    static String lookupDatasetId(Path registry, String sha256) {
        if (!Files.isRegularFile(registry)) {
            return null;
        }
        try {
            for (JsonNode d : new ObjectMapper().readTree(registry.toFile()).path("datasets")) {
                if (sha256.equals(d.path("sha256").asText())) {
                    return d.path("dataset_id").asText(null);
                }
            }
        } catch (IOException e) {
            return null;
        }
        return null;
    }

    public static Ai4iDataset load(Path path) throws IOException {
        byte[] bytes = Files.readAllBytes(path);
        String sha;
        try {
            sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        List<String> lines = new String(bytes, StandardCharsets.UTF_8).lines().toList();
        String[] header = lines.get(0).replace("﻿", "").split(",");
        Map<String, Integer> col = new HashMap<>();
        for (int i = 0; i < header.length; i++) {
            col.put(header[i].trim(), i);
        }
        List<Row> out = new ArrayList<>(lines.size());
        for (String line : lines.subList(1, lines.size())) {
            if (line.isBlank()) {
                continue;
            }
            String[] f = line.split(",");
            Map<String, Object> values = new LinkedHashMap<>();
            for (String[] m : MAP) {
                String raw = f[col.get(m[0])];
                values.put(m[1], "i".equals(m[2]) ? (Object) Integer.parseInt(raw) : (Object) Double.parseDouble(raw));
            }
            Map<String, Boolean> labels = new LinkedHashMap<>();
            for (String ft : FAILURE_TYPES) {
                labels.put(ft, "1".equals(f[col.get(ft)]));
            }
            // RNF ngẫu nhiên: ngoài phạm vi dự đoán, không dùng làm kịch bản hỏng.
            boolean failed = "1".equals(f[col.get("Machine failure")]) && !"1".equals(f[col.get("RNF")]);
            out.add(new Row(Integer.parseInt(f[col.get("UDI")]), f[col.get("Type")], values, failed, labels));
        }
        return new Ai4iDataset(out, sha, lookupDatasetId(path.resolveSibling("datasets.json"), sha));
    }

    public List<Row> rows() {
        return rows;
    }

    public List<Row> pool(String type, boolean failed) {
        return rows.stream().filter(r -> r.type().equals(type) && r.failed() == failed).toList();
    }

    public List<Row> withLabel(String type, String failureType) {
        return rows.stream().filter(r -> r.type().equals(type) && r.labels().get(failureType)).toList();
    }
}
