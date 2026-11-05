package com.maintai.ingest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.maintai.simulator.Ai4iDataset;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * Rule Engine Java phải khớp 100% với ml/src/rules.py — chỗ dễ lệch nhất khi viết lại (dấu &lt; / &lt;= của TWF
 * [200, 240], công thức công suất PWF). Fixture ai4i_rule_flags_expected.csv được sinh bằng CHÍNH ml/src/rules.py:
 * <pre>cd ml && python -c "...rule_alert(pd.read_csv('data/ai4i2020.csv'))..."</pre> (xem backend/README.md).
 */
class RuleEngineParityTest {
    static Path ai4i() {
        return Path.of(System.getProperty("maintai.ai4i-path", "../ml/data/ai4i2020.csv"));
    }

    @Test
    void javaRulesMatchPythonRulesOnAll10000Rows() throws Exception {
        Map<Integer, int[]> expected = new HashMap<>();
        try (InputStream in = getClass().getResourceAsStream("/ai4i_rule_flags_expected.csv")) {
            List<String> lines = new String(in.readAllBytes(), StandardCharsets.UTF_8).lines().toList();
            for (String l : lines.subList(1, lines.size())) {
                String[] f = l.split(",");
                expected.put(Integer.parseInt(f[0]), new int[] {Integer.parseInt(f[1]), Integer.parseInt(f[2]),
                        Integer.parseInt(f[3]), Integer.parseInt(f[4])});
            }
        }
        Ai4iDataset data = Ai4iDataset.load(ai4i());
        assertEquals(10_000, data.rows().size());
        List<String> mismatches = new ArrayList<>();
        for (Ai4iDataset.Row r : data.rows()) {
            Map<String, Object> v = r.values();
            RuleEngine.Flags f = RuleEngine.evaluate(((Number) v.get("airTemperatureK")).doubleValue(),
                    ((Number) v.get("processTemperatureK")).doubleValue(), ((Number) v.get("rotationalSpeedRpm")).doubleValue(),
                    ((Number) v.get("torqueNm")).doubleValue(), ((Number) v.get("toolWearMin")).doubleValue(), r.type());
            int[] e = expected.get(r.udi());
            int[] a = {f.twf() ? 1 : 0, f.hdf() ? 1 : 0, f.pwf() ? 1 : 0, f.osf() ? 1 : 0};
            if (!java.util.Arrays.equals(e, a)) {
                mismatches.add("UDI " + r.udi() + " python=" + java.util.Arrays.toString(e) + " java=" + java.util.Arrays.toString(a));
            }
        }
        assertTrue(mismatches.isEmpty(), mismatches.size() + " dòng lệch, ví dụ: " + mismatches.stream().limit(5).toList());
    }

    @Test
    void thresholdsMatchMlConfig() throws Exception {
        Path config = ai4i().getParent().getParent().resolve("src/config.py");
        String src = Files.readString(config);
        assertEquals(RuleEngine.HDF_DELTA_T_K, num(src, "\"HDF_delta_T_K\":\\s*([0-9.]+)"));
        assertEquals(RuleEngine.HDF_SPEED_RPM, num(src, "\"HDF_speed_rpm\":\\s*([0-9.]+)"));
        assertEquals(RuleEngine.PWF_POWER_LO_W, num(src, "\"PWF_power_W\":\\s*\\(([0-9.]+)"));
        assertEquals(RuleEngine.PWF_POWER_HI_W, num(src, "\"PWF_power_W\":\\s*\\([0-9.]+,\\s*([0-9.]+)"));
        assertEquals(RuleEngine.TWF_WEAR_LO, num(src, "\"TWF_wear_min\":\\s*\\(([0-9.]+)"));
        assertEquals(RuleEngine.TWF_WEAR_HI, num(src, "\"TWF_wear_min\":\\s*\\([0-9.]+,\\s*([0-9.]+)"));
        assertEquals(RuleEngine.OSF_LIMIT_MIN_NM.get("L"), num(src, "\"L\":\\s*([0-9.]+)"));
        assertEquals(RuleEngine.OSF_LIMIT_MIN_NM.get("M"), num(src, "\"M\":\\s*([0-9.]+)"));
        assertEquals(RuleEngine.OSF_LIMIT_MIN_NM.get("H"), num(src, "\"H\":\\s*([0-9.]+)"));
    }

    @Test
    void twfWindowIsClosedOnBothEnds() {
        assertTrue(RuleEngine.evaluate(300, 310, 1500, 40, 200, "L").twf());
        assertTrue(RuleEngine.evaluate(300, 310, 1500, 40, 240, "L").twf());
        assertTrue(!RuleEngine.evaluate(300, 310, 1500, 40, 199, "L").twf());
        assertTrue(!RuleEngine.evaluate(300, 310, 1500, 40, 241, "L").twf());
    }

    private static double num(String src, String regex) {
        Matcher m = Pattern.compile(regex).matcher(src);
        assertTrue(m.find(), "không tìm thấy " + regex + " trong ml/src/config.py");
        return Double.parseDouble(m.group(1));
    }
}
