package com.maintai.ingest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * C4 — Rule Engine trên MỘT bản ghi. Cùng quy tắc vật lý với ml/src/rules.py (ngưỡng ở ml/src/config.py RULES).
 * Dùng cho doer-checker (luật HDF/PWF/OSF kích hoạt mà model báo bình thường thì vẫn cảnh báo) và dự phòng khi
 * ML lỗi hoặc bị tắt. Test RuleEngineParityTest đối chiếu với kết quả của ml/src/rules.py trên 10.000 dòng AI4I.
 */
public final class RuleEngine {
    /**
     * Định danh bộ tham số luật bên dưới, tính ở phía ML: {@code ml/src/rules.py rules_version()}. Quyết định hybrid
     * (decision_versions) ghi phiên bản luật mà cổng TWF được chọn trên đó; HotPathService chỉ áp quyết định khi hai
     * giá trị trùng. Đổi một hằng số luật thì đổi cả giá trị này — ml/tests/test_traceability.py kiểm hai phía.
     */
    public static final String RULES_VERSION = "maintai-rules-4127bbec";

    public static final double HDF_DELTA_T_K = 8.6;
    public static final double HDF_SPEED_RPM = 1380;
    public static final double PWF_POWER_LO_W = 3500;
    public static final double PWF_POWER_HI_W = 9000;
    public static final Map<String, Double> OSF_LIMIT_MIN_NM = Map.of("L", 11000.0, "M", 12000.0, "H", 13000.0);
    public static final double TWF_WEAR_LO = 200;
    public static final double TWF_WEAR_HI = 240;

    /** Cờ từng loại hỏng; core = HDF | PWF | OSF (luật vật lý chặt, dùng cho doer-checker). */
    public record Flags(boolean twf, boolean hdf, boolean pwf, boolean osf) {
        public boolean core() {
            return hdf || pwf || osf;
        }

        public List<String> hits() {
            List<String> out = new ArrayList<>();
            if (twf) out.add("TWF");
            if (hdf) out.add("HDF");
            if (pwf) out.add("PWF");
            if (osf) out.add("OSF");
            return out;
        }

        /** Loại hỏng ưu tiên khi cảnh báo do luật mở. */
        public String primary() {
            return hdf ? "HDF" : pwf ? "PWF" : osf ? "OSF" : twf ? "TWF" : null;
        }

        public Map<String, Boolean> asMap() {
            Map<String, Boolean> m = new LinkedHashMap<>();
            m.put("TWF", twf);
            m.put("HDF", hdf);
            m.put("PWF", pwf);
            m.put("OSF", osf);
            return m;
        }
    }

    private RuleEngine() {}

    public static Flags evaluate(double airK, double processK, double rpm, double torqueNm, double toolWearMin,
                                 String machineType) {
        double power = torqueNm * rpm * 2 * Math.PI / 60;
        boolean hdf = (processK - airK) < HDF_DELTA_T_K && rpm < HDF_SPEED_RPM;
        boolean pwf = power < PWF_POWER_LO_W || power > PWF_POWER_HI_W;
        boolean osf = torqueNm * toolWearMin > OSF_LIMIT_MIN_NM.get(machineType);
        boolean twf = toolWearMin >= TWF_WEAR_LO && toolWearMin <= TWF_WEAR_HI; // pandas between(): hai đầu đóng
        return new Flags(twf, hdf, pwf, osf);
    }

    public static Flags evaluate(DataContract.Result r, String machineType) {
        return evaluate(r.d("air_temp_k"), r.d("process_temp_k"), r.d("rotational_speed_rpm"), r.d("torque_nm"),
                r.d("tool_wear_min"), machineType);
    }
}
