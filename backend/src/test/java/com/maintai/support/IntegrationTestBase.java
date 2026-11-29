package com.maintai.support;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * Bậc 3 — integration: toàn bộ Spring context của profile `api` + PostgreSQL thật (Testcontainers) + ML giả qua HTTP.
 *
 * <p>Mọi lớp *IT dùng CHUNG cấu hình này nên Spring chỉ dựng context một lần. Dữ liệu là dùng chung, vì vậy mỗi
 * test tự lấy máy chưa có cảnh báo mở ({@link #freeMachine()}) và seq không trùng ({@link #nextSeq()}).
 * ML giả mặc định trả 503 → hot path dự phòng bằng Rule Engine; test nào cần ML thì tự đặt phản hồi.
 */
@Tag("integration")
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("api")
public abstract class IntegrationTestBase {
    public static final String INGEST_KEY = "mk_ingest_demo_7f3a9c2e5b1d4f60";
    public static final String OTP = "123456";
    /** Bản ghi kích hoạt luật HDF (Delta T < 8.6 K và tốc độ < 1380 rpm). */
    public static final String HDF_VALUES = """
            {"airTemperatureK":302.0,"processTemperatureK":309.0,"rotationalSpeedRpm":1300,"torqueNm":60.0,"toolWearMin":50}""";
    public static final String NORMAL_VALUES = """
            {"airTemperatureK":298.1,"processTemperatureK":308.6,"rotationalSpeedRpm":1551,"torqueNm":42.8,"toolWearMin":0}""";

    protected static final StubHttpServer ML = new StubHttpServer();
    protected static final ObjectMapper JSON = new ObjectMapper();
    private static final AtomicLong SEQ = new AtomicLong(System.currentTimeMillis());
    private static final Set<String> HANDED_OUT = ConcurrentHashMap.newKeySet();
    private static final Map<String, String> TOKENS = new ConcurrentHashMap<>();

    @Autowired protected MockMvc mvc;

    @DynamicPropertySource
    static void wire(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", MaintaiDatabase::jdbcUrl);
        r.add("spring.datasource.username", () -> "maintai_api_login");
        r.add("spring.datasource.password", () -> MaintaiDatabase.API_PASSWORD);
        r.add("maintai.app-env", () -> "dev");
        r.add("maintai.otp-dev-code", () -> OTP);
        r.add("maintai.session-secret", () -> TestProps.STRONG_SECRET);
        r.add("maintai.inference-mode", () -> "http");
        r.add("maintai.ml-url", ML::url);
        r.add("maintai.ml-timeout-ms", () -> "3000"); // IT không kiểm đường timeout; 800 ms dễ hụt trên runner CI chậm
        r.add("maintai.watchdog-enabled", () -> "false");
        r.add("PM_INITIAL_DELAY_MS", () -> "86400000");
        r.add("API_DOCS_ENABLED", () -> "true"); // OpenApiIT; bật chung để mọi *IT dùng một context
    }

    @BeforeEach
    void resetMl() {
        ML.reset();
    }

    // ------------------------------------------------------------ HTTP
    protected static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder b, String body) {
        return b.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    protected static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b, String token) {
        return b.header("Authorization", "Bearer " + token);
    }

    protected JsonNode body(MvcResult r) throws Exception {
        String s = r.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        return s.isEmpty() ? JSON.nullNode() : JSON.readTree(s);
    }

    protected MvcResult perform(MockHttpServletRequestBuilder b) throws Exception {
        return mvc.perform(b).andReturn();
    }

    // ------------------------------------------------------------ phiên đăng nhập (tài khoản của db/seed)
    protected String supervisorToken() throws Exception {
        return TOKENS.computeIfAbsent("sup:truongca.a", k -> {
            try {
                MvcResult r = perform(json(post("/api/auth/supervisor/login"),
                        "{\"username\":\"truongca.a\",\"password\":\"maintai123\"}"));
                return body(r).path("accessToken").asText();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
    }

    /** Token KTV qua OTP. Cache theo số máy: backend chặn yêu cầu OTP lặp lại trong 30 s. */
    protected String technicianToken(String phone) {
        return TOKENS.computeIfAbsent("tech:" + phone, k -> {
            try {
                perform(json(post("/api/auth/technician/otp"), "{\"phone\":\"" + phone + "\"}"));
                MvcResult r = perform(json(post("/api/auth/technician/verify"),
                        "{\"phone\":\"" + phone + "\",\"code\":\"" + OTP + "\"}"));
                String token = body(r).path("accessToken").asText();
                if (token.isEmpty()) {
                    throw new IllegalStateException("OTP cho " + phone + " thất bại: " + r.getResponse().getContentAsString());
                }
                return token;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
    }

    /** KTV Khu A (ktv.an). */
    protected String techA() {
        return technicianToken("0900000001");
    }

    /** KTV Khu B (ktv.giang). */
    protected String techB() {
        return technicianToken("0900000002");
    }

    // ------------------------------------------------------------ dữ liệu
    protected static long nextSeq() {
        return SEQ.incrementAndGet();
    }

    protected MvcResult ingest(String machine, String values) throws Exception {
        return ingest(machine, nextSeq(), values);
    }

    protected MvcResult ingest(String machine, long seq, String values) throws Exception {
        return perform(json(post("/api/ingest").header("X-API-Key", INGEST_KEY),
                "{\"machineId\":\"" + machine + "\",\"seq\":" + seq + ",\"values\":" + values + "}"));
    }

    /** Máy đang dùng, chưa có cảnh báo mở và chưa được test nào khác trong JVM này lấy. */
    protected static synchronized String freeMachine() throws SQLException {
        List<String> codes = query("""
                SELECT m.code FROM machines m
                WHERE m.decommissioned_on IS NULL
                  AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.machine_id = m.id AND a.status NOT IN ('RESOLVED', 'FALSE_ALARM'))
                ORDER BY m.code DESC""");
        for (String c : codes) {
            if (HANDED_OUT.add(c)) {
                return c;
            }
        }
        throw new IllegalStateException("Hết máy trống cảnh báo trong DB test");
    }

    /** Mã cảnh báo vừa mở bởi một lần ingest (khoá "alert.id" của response). */
    protected String openHdfAlert(String machine) throws Exception {
        MvcResult r = ingest(machine, HDF_VALUES);
        JsonNode alert = body(r).path("alert");
        if (r.getResponse().getStatus() != 200 || alert.isMissingNode() || alert.isNull()) {
            throw new IllegalStateException("Ingest HDF không mở cảnh báo: " + r.getResponse().getContentAsString());
        }
        return alert.path("id").asText();
    }

    protected List<String> checklistIds(String alertCode) throws Exception {
        JsonNode items = body(perform(as(get("/api/alerts/" + alertCode + "/checklist"), supervisorToken()))).path("items");
        List<String> ids = new ArrayList<>();
        items.forEach(i -> ids.add(i.path("id").asText()));
        return ids;
    }

    // ------------------------------------------------------------ truy vấn kiểm tra (superuser, chỉ đọc)
    protected static List<String> query(String sql, Object... args) throws SQLException {
        try (Connection c = MaintaiDatabase.superuser(); PreparedStatement st = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                st.setObject(i + 1, args[i]);
            }
            List<String> out = new ArrayList<>();
            try (ResultSet rs = st.executeQuery()) {
                while (rs.next()) {
                    out.add(rs.getString(1));
                }
            }
            return out;
        }
    }

    protected static String scalar(String sql, Object... args) throws SQLException {
        List<String> rows = query(sql, args);
        return rows.isEmpty() ? null : rows.get(0);
    }
}
