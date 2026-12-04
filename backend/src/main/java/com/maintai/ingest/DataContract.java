package com.maintai.ingest;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * C2 — data contract cho bản ghi cảm biến (bước 3: "Server kiểm tra tính hợp lệ của dữ liệu").
 *
 * <p>Không impute âm thầm: trường lỗi để NULL, bản ghi bị gắn mức INVALID/SUSPECT và vẫn được lưu
 * nguyên văn (sensor_readings.raw) làm bằng chứng. Mức độ của từng luật nằm trong bảng
 * data_quality_rules; {@link #DEFAULT_SEVERITY} chỉ là giá trị dự phòng.
 */
public final class DataContract {

    /**
     * Định danh phần contract dùng chung với ML (tên đặc trưng, miền huấn luyện domLo..domHi, loại máy), tính ở phía ML:
     * {@code ml/src/data.py contract_version()}. ML trả giá trị này trong mỗi kết quả /predict; HotPathService chấm
     * bằng luật khi hai giá trị khác nhau (CONTRACT_MISMATCH). Đổi miền huấn luyện thì đổi cả giá trị này —
     * ml/tests/test_traceability.py kiểm hai phía.
     */
    public static final String CONTRACT_VERSION = "maintai-contract-c1576ac3";

    /** Trường API, cột DB, kiểu nguyên?, giới hạn vật lý, miền huấn luyện AI4I (= ml/src/config.py VALID_RANGES), tên cột ML. */
    public record Field(String api, String column, boolean integer, double physLo, double physHi,
                        double domLo, double domHi, String mlName) {}

    public static final List<Field> FIELDS = List.of(
            new Field("airTemperatureK", "air_temp_k", false, 250, 400, 293, 306, "Air temperature [K]"),
            new Field("processTemperatureK", "process_temp_k", false, 250, 450, 298, 316, "Process temperature [K]"),
            new Field("rotationalSpeedRpm", "rotational_speed_rpm", true, 0, 6000, 1000, 3000, "Rotational speed [rpm]"),
            new Field("torqueNm", "torque_nm", false, 0, 200, 0, 100, "Torque [Nm]"),
            new Field("toolWearMin", "tool_wear_min", true, 0, 1000, 0, 260, "Tool wear [min]"));

    /** Cột nhãn của AI4I: payload phục vụ không bao giờ được chứa (DB cũng chặn bằng CHECK ở cấp 1). */
    public static final Set<String> LABEL_KEYS =
            Set.of("machine failure", "machine_failure", "machinefailure", "twf", "hdf", "pwf", "osf", "rnf");

    public static final Map<String, String> DEFAULT_SEVERITY = Map.of(
            "MISSING_FIELD", "INVALID", "WRONG_TYPE", "INVALID", "PHYSICAL_LIMIT", "INVALID", "TEMP_RELATION", "INVALID",
            "STUCK_VALUE", "SUSPECT", "OUT_OF_TRAINING_DOMAIN", "SUSPECT", "CLOCK_SKEW", "SUSPECT");

    public static final int STUCK_WINDOW = 3;
    public static final Duration CLOCK_SKEW = Duration.ofMinutes(15);

    public record Issue(String field, String detail) {}

    public record Result(Map<String, Number> values, Map<String, Issue> issues, String qualityStatus) {
        public boolean isInvalid() {
            return "INVALID".equals(qualityStatus);
        }

        /** Bản ghi đúng 6 cột đầu vào của ml/src/predict.py. */
        public Map<String, Object> modelRecord(String machineType) {
            Map<String, Object> rec = new LinkedHashMap<>();
            rec.put("Type", machineType);
            for (Field f : FIELDS) {
                rec.put(f.mlName(), values.get(f.column()));
            }
            return rec;
        }

        public double d(String column) {
            return values.get(column).doubleValue();
        }
    }

    private DataContract() {}

    /** QA-BE-01: duyệt mọi cấp, kể cả mảng. */
    public static List<String> findLabelKeys(JsonNode node) {
        List<String> found = new ArrayList<>();
        if (node == null) {
            return found;
        }
        if (node.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> it = node.fields();
            while (it.hasNext()) {
                var e = it.next();
                if (LABEL_KEYS.contains(e.getKey().trim().toLowerCase(Locale.ROOT))) {
                    found.add(e.getKey());
                }
                found.addAll(findLabelKeys(e.getValue()));
            }
        } else if (node.isArray()) {
            node.forEach(child -> found.addAll(findLabelKeys(child)));
        }
        return found;
    }

    private static void add(Map<String, Issue> issues, String rule, String field, String detail) {
        // PK (reading_id, rule_code): gộp nhiều trường vào một dòng.
        issues.merge(rule, new Issue(field, detail), (a, b) -> new Issue(a.field(), a.detail() + "; " + b.detail()));
    }

    public static Result check(JsonNode values, OffsetDateTime measuredAt, OffsetDateTime receivedAt,
                               List<Map<String, Number>> previous, Map<String, String> severity) {
        Map<String, String> sev = severity == null || severity.isEmpty() ? DEFAULT_SEVERITY : severity;
        Map<String, Issue> issues = new LinkedHashMap<>();
        Map<String, Number> parsed = new LinkedHashMap<>();

        for (Field f : FIELDS) {
            JsonNode v = values != null && values.isObject() ? values.get(f.api()) : null;
            if (v == null || v.isNull() || v.isMissingNode()) {
                add(issues, "MISSING_FIELD", f.api(), "thiếu " + f.api());
                parsed.put(f.column(), null);
                continue;
            }
            if (!v.isNumber() || !Double.isFinite(v.asDouble())) {
                add(issues, "WRONG_TYPE", f.api(), f.api() + "=" + v + " không phải số hữu hạn");
                parsed.put(f.column(), null);
                continue;
            }
            double num = v.asDouble();
            if (f.integer() && num != Math.rint(num)) {
                add(issues, "WRONG_TYPE", f.api(), f.api() + "=" + v + " phải là số nguyên");
                parsed.put(f.column(), null);
                continue;
            }
            if (num < f.physLo() || num > f.physHi()) {
                add(issues, "PHYSICAL_LIMIT", f.api(),
                        f.api() + "=" + v + " ngoài giới hạn vật lý [" + fmt(f.physLo()) + ", " + fmt(f.physHi()) + "]");
                parsed.put(f.column(), null);
                continue;
            }
            parsed.put(f.column(), f.integer() ? (Number) (long) num : (Number) num);
            if (num < f.domLo() || num > f.domHi()) {
                add(issues, "OUT_OF_TRAINING_DOMAIN", f.api(),
                        f.api() + "=" + v + " ngoài miền huấn luyện [" + fmt(f.domLo()) + ", " + fmt(f.domHi()) + "]");
            }
        }

        Number air = parsed.get("air_temp_k");
        Number proc = parsed.get("process_temp_k");
        if (air != null && proc != null && proc.doubleValue() < air.doubleValue()) {
            add(issues, "TEMP_RELATION", "processTemperatureK",
                    "nhiệt độ quy trình " + proc + " < nhiệt độ khí " + air);
        }

        boolean complete = FIELDS.stream().allMatch(f -> parsed.get(f.column()) != null);
        if (complete && previous != null && previous.size() >= STUCK_WINDOW - 1) {
            boolean stuck = previous.subList(0, STUCK_WINDOW - 1).stream().allMatch(p -> FIELDS.stream()
                    .allMatch(f -> p.get(f.column()) != null
                            && p.get(f.column()).doubleValue() == parsed.get(f.column()).doubleValue()));
            if (stuck) {
                add(issues, "STUCK_VALUE", null, STUCK_WINDOW + " bản ghi liên tiếp giống hệt nhau");
            }
        }

        if (measuredAt != null && receivedAt != null) {
            long skew = Math.abs(Duration.between(measuredAt, receivedAt).getSeconds());
            if (skew > CLOCK_SKEW.getSeconds()) {
                add(issues, "CLOCK_SKEW", "measuredAt", "lệch " + skew + " s so với giờ nhận");
            }
        }

        String status = "VALID";
        for (String rule : issues.keySet()) {
            String level = sev.getOrDefault(rule, DEFAULT_SEVERITY.getOrDefault(rule, "INVALID"));
            if ("INVALID".equals(level)) {
                status = "INVALID";
            } else if ("VALID".equals(status)) {
                status = "SUSPECT";
            }
        }
        // CHECK của sensor_readings: thiếu giá trị nào thì bản ghi phải là INVALID, kể cả khi nhóm vận hành
        // hạ mức một luật xuống SUSPECT trong data_quality_rules.
        if (!complete) {
            status = "INVALID";
        }
        return new Result(parsed, issues, status);
    }

    private static String fmt(double d) {
        return d == Math.rint(d) ? String.valueOf((long) d) : String.valueOf(d);
    }
}
