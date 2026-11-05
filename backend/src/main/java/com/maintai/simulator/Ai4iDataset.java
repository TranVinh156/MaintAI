package com.maintai.simulator;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Đọc ml/data/ai4i2020.csv. Cột nhãn (Machine failure, TWF…RNF) CHỈ dùng để chọn kịch bản phát lại,
 * không bao giờ nằm trong {@link Row#values()} gửi đi.
 */
public final class Ai4iDataset {

    public record Row(int udi, String type, Map<String, Object> values, boolean failed, Map<String, Boolean> labels) {}

    private static final String[][] MAP = {
            {"Air temperature [K]", "airTemperatureK", "d"}, {"Process temperature [K]", "processTemperatureK", "d"},
            {"Rotational speed [rpm]", "rotationalSpeedRpm", "i"}, {"Torque [Nm]", "torqueNm", "d"},
            {"Tool wear [min]", "toolWearMin", "i"}};
    public static final String[] FAILURE_TYPES = {"TWF", "HDF", "PWF", "OSF"};

    private final List<Row> rows;

    private Ai4iDataset(List<Row> rows) {
        this.rows = rows;
    }

    public static Ai4iDataset load(Path path) throws IOException {
        List<String> lines = Files.readAllLines(path, StandardCharsets.UTF_8);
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
        return new Ai4iDataset(out);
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
