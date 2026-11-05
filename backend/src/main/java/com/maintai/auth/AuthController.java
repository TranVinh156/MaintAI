package com.maintai.auth;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.common.TraceFilter;
import com.maintai.config.AppProperties;
import com.maintai.security.CurrentUser;
import com.maintai.security.PasswordHasher;
import com.maintai.security.TokenService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** UC01 Đăng nhập. Trưởng ca: tài khoản/mật khẩu. Kỹ thuật viên: số điện thoại + OTP. */
@RestController
@RequestMapping("/api/auth")
@Profile("api")
public class AuthController {
    private static final Logger log = LoggerFactory.getLogger(AuthController.class);
    /** Hash giả để so khớp khi không có user: thời gian phản hồi không lộ tài khoản tồn tại hay không. */
    private static final String DUMMY_HASH = PasswordHasher.hash("không-dùng");

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final TokenService tokens;
    private final Events events;
    private final AppProperties props;
    private final SecureRandom random = new SecureRandom();

    public AuthController(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, TokenService tokens, Events events,
                          AppProperties props) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.tokens = tokens;
        this.events = events;
        this.props = props;
    }

    public record SupervisorLogin(@NotBlank @Size(max = 64) String username, @NotBlank @Size(max = 256) String password) {}

    public record OtpRequest(@NotBlank @Size(max = 24) String phone) {}

    public record OtpVerify(@NotBlank @Size(max = 24) String phone, @NotBlank @Pattern(regexp = "[0-9]{6}") String code) {}

    /** '0900 000 001' | '84900000001' | '+84900000001' -> '+84900000001' (E.164, mặc định Việt Nam). */
    public static String normalizePhone(String phone) {
        String p = phone.trim().replaceAll("[^0-9+]", "");
        if (p.startsWith("+")) {
            return p;
        }
        if (p.startsWith("84")) {
            return "+" + p;
        }
        if (p.startsWith("0")) {
            return "+84" + p.substring(1);
        }
        return "+" + p;
    }

    private String otpHash(long userId, String code) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(("otp:" + props.sessionSecret()).getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((userId + ":" + code).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private void auditLogin(long userId, String method, HttpServletRequest req) {
        tx.executeWithoutResult(s -> events.audit(userId, "auth.login", "user", userId, TraceFilter.of(req), Map.of("method", method)));
    }

    @PostMapping("/supervisor/login")
    public Map<String, Object> supervisorLogin(@Valid @RequestBody SupervisorLogin body, HttpServletRequest req) {
        Map<String, Object> u = rows.one("""
                SELECT id, full_name, role_code, password_hash FROM users
                WHERE lower(username) = lower(?) AND disabled_at IS NULL""", body.username().trim());
        boolean ok = PasswordHasher.verify(body.password(), u == null ? DUMMY_HASH : (String) u.get("password_hash"));
        if (u == null || !ok || Arrays.stream(CurrentUser.SUPERVISOR_ROLES).noneMatch(u.get("role_code")::equals)) {
            throw ApiException.unauthorized("Tên đăng nhập hoặc mật khẩu không đúng.");
        }
        long id = ((Number) u.get("id")).longValue();
        auditLogin(id, "password", req);
        return Map.of("accessToken", tokens.issue(id, (String) u.get("role_code")),
                "user", Map.of("name", u.get("full_name"), "role", u.get("role_code")));
    }

    @PostMapping("/technician/otp")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void requestOtp(@Valid @RequestBody OtpRequest body) {
        String phone = normalizePhone(body.phone());
        Map<String, Object> u = rows.one("""
                SELECT id FROM users WHERE phone_e164 = ? AND role_code = 'technician' AND disabled_at IS NULL""", phone);
        if (u == null) {
            return; // luôn 204: không tiết lộ số điện thoại có trong hệ thống hay không
        }
        long userId = ((Number) u.get("id")).longValue();
        Integer recent = jdbc.queryForObject(
                "SELECT count(*)::int FROM otp_challenges WHERE user_id = ? AND created_at > now() - interval '30 seconds'",
                Integer.class, userId);
        if (recent != null && recent > 0) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Vui lòng đợi 30 giây trước khi yêu cầu mã mới.");
        }
        String dev = props.effectiveOtpDevCode();
        String code = dev != null ? dev : String.format("%06d", random.nextInt(1_000_000));
        jdbc.update("INSERT INTO otp_challenges (user_id, code_hash, expires_at) VALUES (?, ?, now() + make_interval(secs => ?))",
                userId, otpHash(userId, code), props.otpTtlSeconds());
        // Chưa tích hợp nhà cung cấp SMS: chỉ ghi log ở môi trường dev.
        if (props.isDev()) {
            log.info("OTP cho {}: {}", phone, code);
        }
    }

    @PostMapping("/technician/verify")
    public Map<String, Object> verifyOtp(@Valid @RequestBody OtpVerify body, HttpServletRequest req) {
        String phone = normalizePhone(body.phone());
        ApiException fail = ApiException.unauthorized("Mã xác thực chưa đúng hoặc đã hết hạn.");
        int maxAttempts = Math.min(props.otpMaxAttempts(), 10); // CHECK attempt_count <= 10
        Map<String, Object> ch = rows.one("""
                SELECT o.id, o.code_hash, o.attempt_count, u.id AS user_id, u.full_name, u.role_code, a.name AS area
                FROM otp_challenges o JOIN users u ON u.id = o.user_id LEFT JOIN areas a ON a.id = u.home_area_id
                WHERE u.phone_e164 = ? AND u.disabled_at IS NULL AND o.consumed_at IS NULL AND o.expires_at > now()
                ORDER BY o.created_at DESC LIMIT 1""", phone);
        if (ch == null || ((Number) ch.get("attempt_count")).intValue() >= maxAttempts) {
            throw fail;
        }
        long userId = ((Number) ch.get("user_id")).longValue();
        boolean match = MessageDigest.isEqual(((String) ch.get("code_hash")).getBytes(StandardCharsets.US_ASCII),
                otpHash(userId, body.code()).getBytes(StandardCharsets.US_ASCII));
        if (!match) {
            jdbc.update("UPDATE otp_challenges SET attempt_count = attempt_count + 1 WHERE id = ? AND attempt_count < ?",
                    ch.get("id"), maxAttempts);
            throw fail;
        }
        // Dùng một lần: chỉ một request đổi được consumed_at (chống dùng lại đồng thời).
        int consumed = jdbc.update("UPDATE otp_challenges SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL", ch.get("id"));
        if (consumed != 1) {
            throw fail;
        }
        auditLogin(userId, "otp", req);
        Map<String, Object> user = new LinkedHashMap<>();
        user.put("name", ch.get("full_name"));
        user.put("area", ch.get("area"));
        user.put("role", ch.get("role_code"));
        return Map.of("accessToken", tokens.issue(userId, (String) ch.get("role_code")), "user", user);
    }

    @GetMapping("/me")
    public Map<String, Object> me(CurrentUser user) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", user.id());
        out.put("name", user.fullName());
        out.put("role", user.role());
        out.put("area", user.homeAreaName());
        return out;
    }
}
