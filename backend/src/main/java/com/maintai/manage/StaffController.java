package com.maintai.manage;

import com.maintai.auth.AuthController;
import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.common.TraceFilter;
import com.maintai.security.CurrentUser;
import com.maintai.security.PasswordHasher;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Nhân viên, kỹ năng, chứng chỉ (V006). Bảng users vẫn không cấp quyền ghi cho api: tạo/sửa/khoá đi qua
 * fn_user_save / fn_user_set_active (SECURITY DEFINER, tự kiểm tra người gọi là admin và ghi audit).
 */
@RestController
@RequestMapping("/api")
@Profile("api")
@Validated
public class StaffController {
    static final String TODAY = "(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date";

    private static final String USER_SQL = """
            SELECT u.id, u.username, u.full_name AS "fullName", u.role_code AS role, r.name_vi AS "roleName",
                   a.code AS "areaCode", a.name AS area, u.phone_e164 AS phone, u.email, u.employee_code AS "employeeCode",
                   u.job_title AS "jobTitle", u.disabled_at IS NULL AS "isActive", u.created_at AS "createdAt",
                   u.password_hash IS NOT NULL AS "hasPassword",
                   (SELECT count(*) FROM work_orders w WHERE w.assignee_user_id = u.id
                      AND w.status IN ('PENDING_ACCEPT', 'IN_PROGRESS'))::int AS "openWorkOrders"
            FROM users u JOIN roles r ON r.code = u.role_code LEFT JOIN areas a ON a.id = u.home_area_id""";

    static final String USER_SKILLS_SQL = """
            SELECT us.user_id, s.code, s.name, s.is_safety_cert AS "isSafetyCert", us.certified_on AS "certifiedOn",
                   us.expires_on AS "expiresOn",
                   (us.expires_on IS NULL OR us.expires_on >= %1$s) AS valid,
                   (us.expires_on IS NOT NULL AND us.expires_on >= %1$s AND us.expires_on < %1$s + 30) AS "expiringSoon"
            FROM user_skills us JOIN skills s ON s.code = us.skill_code
            WHERE us.user_id = ANY(?::bigint[]) ORDER BY s.is_safety_cert DESC, s.name""".formatted(TODAY);

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;

    public StaffController(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
    }

    private List<Map<String, Object>> withSkills(List<Map<String, Object>> users) {
        if (users.isEmpty()) {
            return users;
        }
        String ids = users.stream().map(u -> String.valueOf(u.get("id"))).collect(Collectors.joining(",", "{", "}"));
        Map<Long, List<Map<String, Object>>> byUser = new LinkedHashMap<>();
        for (Map<String, Object> s : rows.list(USER_SKILLS_SQL, ids)) {
            long uid = ((Number) s.remove("user_id")).longValue();
            byUser.computeIfAbsent(uid, k -> new ArrayList<>()).add(s);
        }
        return users.stream().map(u -> {
            Map<String, Object> out = new LinkedHashMap<>(u);
            out.put("skills", byUser.getOrDefault(((Number) u.get("id")).longValue(), List.of()));
            return out;
        }).toList();
    }

    private Map<String, Object> user(long id) {
        return withSkills(List.of(rows.require("người dùng", USER_SQL + " WHERE u.id = ?", id))).get(0);
    }

    // ================================================================ nhân viên
    @GetMapping("/admin/users")
    public List<Map<String, Object>> users(@RequestParam(defaultValue = "true") boolean includeDisabled, CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        return withSkills(rows.list(USER_SQL + (includeDisabled ? "" : " WHERE u.disabled_at IS NULL")
                + " ORDER BY u.disabled_at IS NOT NULL, u.role_code, a.code NULLS FIRST, u.full_name"));
    }

    @GetMapping("/admin/users/{id}")
    public Map<String, Object> userDetail(@PathVariable long id, CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        return user(id);
    }

    /** Hồ sơ của chính mình (mọi vai trò): KTV xem chứng chỉ và hạn. */
    @GetMapping("/staff/me")
    public Map<String, Object> me(CurrentUser user) {
        return user(user.id());
    }

    public record UserIn(@Pattern(regexp = "[a-z0-9._-]{3,64}") String username, @NotBlank @Size(max = 120) String fullName,
                         @NotNull @Pattern(regexp = "technician|shift_lead|production_manager|ml_engineer|admin") String role,
                         @Size(max = 8) String areaCode, @Size(max = 24) String phone,
                         @Size(min = 8, max = 128) String password,
                         @Pattern(regexp = "[A-Z0-9-]{2,20}") String employeeCode, @Email @Size(max = 160) String email,
                         @Size(max = 120) String jobTitle) {}

    private long saveUser(Long id, UserIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        boolean technician = "technician".equals(body.role());
        String phone = body.phone() == null || body.phone().isBlank() ? null : AuthController.normalizePhone(body.phone());
        if (phone != null && !phone.matches("\\+[1-9][0-9]{7,14}")) {
            throw ApiException.unprocessable("Số điện thoại không hợp lệ.");
        }
        if (technician && (phone == null || body.areaCode() == null || body.areaCode().isBlank())) {
            throw ApiException.unprocessable("Kỹ thuật viên cần số điện thoại (đăng nhập OTP) và khu phụ trách.");
        }
        if (!technician && (body.username() == null || body.username().isBlank())) {
            throw ApiException.unprocessable("Vai trò này đăng nhập bằng mật khẩu nên cần tên đăng nhập.");
        }
        if (!technician && id == null && (body.password() == null || body.password().isBlank())) {
            throw ApiException.unprocessable("Tạo tài khoản đăng nhập bằng mật khẩu cần mật khẩu ban đầu (≥ 8 ký tự).");
        }
        Integer areaId = null;
        if (body.areaCode() != null && !body.areaCode().isBlank()) {
            areaId = jdbc.query("SELECT id FROM areas WHERE code = ?", rs -> rs.next() ? rs.getInt(1) : null, body.areaCode());
            if (areaId == null) {
                throw ApiException.unprocessable("Khu '" + body.areaCode() + "' không tồn tại.");
            }
        }
        String hash = body.password() == null || body.password().isBlank() ? null : PasswordHasher.hash(body.password());
        Integer area = areaId;
        Long saved = tx.execute(s -> jdbc.queryForObject("""
                SELECT fn_user_save(?::bigint, ?::bigint, ?::text, ?::text, ?::text, ?::smallint, ?::text, ?::text,
                                    ?::text, ?::text, ?::text, ?::uuid)""", Long.class,
                user.id(), id, blank(body.username()), body.fullName().trim(), body.role(), area, phone, hash,
                blank(body.employeeCode()), blank(body.email()), blank(body.jobTitle()), TraceFilter.of(req)));
        return saved;
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    @PostMapping("/admin/users")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createUser(@Valid @RequestBody UserIn body, CurrentUser user, HttpServletRequest req) {
        return user(saveUser(null, body, user, req));
    }

    @PutMapping("/admin/users/{id}")
    public Map<String, Object> updateUser(@PathVariable long id, @Valid @RequestBody UserIn body, CurrentUser user,
                                          HttpServletRequest req) {
        return user(saveUser(id, body, user, req));
    }

    @PostMapping("/admin/users/{id}/disable")
    public Map<String, Object> disable(@PathVariable long id, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        tx.executeWithoutResult(s -> jdbc.query("SELECT fn_user_set_active(?::bigint, ?::bigint, false, ?::uuid)", rs -> null,
                user.id(), id, TraceFilter.of(req)));
        return user(id);
    }

    @PostMapping("/admin/users/{id}/enable")
    public Map<String, Object> enable(@PathVariable long id, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        tx.executeWithoutResult(s -> jdbc.query("SELECT fn_user_set_active(?::bigint, ?::bigint, true, ?::uuid)", rs -> null,
                user.id(), id, TraceFilter.of(req)));
        return user(id);
    }

    public record SkillGrant(@NotBlank @Size(max = 20) String code, @NotNull LocalDate certifiedOn, LocalDate expiresOn) {}

    public record SkillsBody(@NotNull @Size(max = 50) List<@Valid SkillGrant> skills) {}

    /** Thay toàn bộ kỹ năng/chứng chỉ của một người (admin). */
    @PutMapping("/admin/users/{id}/skills")
    public Map<String, Object> setSkills(@PathVariable long id, @Valid @RequestBody SkillsBody body, CurrentUser user,
                                         HttpServletRequest req) {
        user.requireRole("admin");
        Set<String> codes = new HashSet<>();
        for (SkillGrant g : body.skills()) {
            if (!codes.add(g.code())) {
                throw ApiException.unprocessable("Kỹ năng " + g.code() + " bị lặp.");
            }
            if (g.expiresOn() != null && g.expiresOn().isBefore(g.certifiedOn())) {
                throw ApiException.unprocessable("Ngày hết hạn của " + g.code() + " phải sau ngày cấp.");
            }
        }
        rows.require("người dùng", "SELECT id FROM users WHERE id = ?", id);
        tx.executeWithoutResult(s -> {
            String keep = codes.stream().collect(Collectors.joining(",", "{", "}"));
            jdbc.update("DELETE FROM user_skills WHERE user_id = ? AND NOT (skill_code = ANY(?::text[]))", id, keep);
            for (SkillGrant g : body.skills()) {
                int n = jdbc.update("""
                        INSERT INTO user_skills (user_id, skill_code, certified_on, expires_on, granted_by)
                        SELECT ?, code, ?, ?, ? FROM skills WHERE code = ?
                        ON CONFLICT (user_id, skill_code) DO UPDATE
                          SET certified_on = EXCLUDED.certified_on, expires_on = EXCLUDED.expires_on,
                              granted_by = EXCLUDED.granted_by, granted_at = now()""",
                        id, g.certifiedOn(), g.expiresOn(), user.id(), g.code());
                if (n != 1) {
                    throw ApiException.unprocessable("Kỹ năng '" + g.code() + "' không tồn tại.");
                }
            }
            events.audit(user.id(), "user.skills", "user", id, TraceFilter.of(req),
                    Map.of("skills", body.skills().stream().map(g -> g.code() + ":" + (g.expiresOn() == null ? "-" : g.expiresOn())).toList()));
        });
        return user(id);
    }

    // ================================================================ danh mục kỹ năng
    private static final String SKILL_SQL = """
            SELECT s.code, s.name, s.failure_type_code AS "failureType", s.is_safety_cert AS "isSafetyCert",
                   s.validity_months AS "validityMonths", s.retired_at IS NOT NULL AS retired,
                   (SELECT count(*) FROM user_skills us JOIN users u ON u.id = us.user_id
                     WHERE us.skill_code = s.code AND u.disabled_at IS NULL
                       AND (us.expires_on IS NULL OR us.expires_on >= %s))::int AS "validHolders"
            FROM skills s""".formatted(TODAY);

    @GetMapping("/skills")
    public List<Map<String, Object>> skills(CurrentUser user) {
        return rows.list(SKILL_SQL + " ORDER BY s.retired_at IS NOT NULL, s.is_safety_cert DESC, s.name");
    }

    public record SkillIn(@NotNull @Pattern(regexp = "[A-Z0-9_-]{2,20}") String code, @NotBlank @Size(max = 120) String name,
                          @Pattern(regexp = "TWF|HDF|PWF|OSF|RNF") String failureType, boolean isSafetyCert,
                          @Positive @Max(120) Integer validityMonths) {}

    @PostMapping("/skills")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createSkill(@Valid @RequestBody SkillIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        tx.executeWithoutResult(s -> {
            jdbc.update("INSERT INTO skills (code, name, failure_type_code, is_safety_cert, validity_months) VALUES (?,?,?,?,?)",
                    body.code(), body.name().trim(), body.failureType(), body.isSafetyCert(), body.validityMonths());
            events.audit(user.id(), "skill.create", "skill", body.code(), TraceFilter.of(req), Map.of("safety", body.isSafetyCert()));
        });
        return rows.one(SKILL_SQL + " WHERE s.code = ?", body.code());
    }

    @DeleteMapping("/skills/{code}")
    public Map<String, Object> retireSkill(@PathVariable String code, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        tx.executeWithoutResult(s -> {
            rows.require("kỹ năng đang dùng", "UPDATE skills SET retired_at = now() WHERE code = ? AND retired_at IS NULL RETURNING code", code);
            events.audit(user.id(), "skill.retire", "skill", code, TraceFilter.of(req), Map.of());
        });
        return rows.one(SKILL_SQL + " WHERE s.code = ?", code);
    }

    public record TemplateSkillsBody(@NotNull @Size(max = 20) List<@NotBlank @Size(max = 20) String> skills) {}

    /** Chứng chỉ bắt buộc của mẫu checklist (áp cho lệnh tạo SAU thời điểm đổi). Chỉ admin: đây là quy tắc an toàn. */
    @PutMapping("/checklist-templates/{id}/skills")
    public Map<String, Object> setTemplateSkills(@PathVariable int id, @Valid @RequestBody TemplateSkillsBody body,
                                                 CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        rows.require("mẫu checklist", "SELECT id FROM checklist_templates WHERE id = ?", id);
        tx.executeWithoutResult(s -> {
            jdbc.update("DELETE FROM checklist_template_skills WHERE template_id = ?", id);
            for (String code : new java.util.TreeSet<>(body.skills())) {
                int n = jdbc.update("INSERT INTO checklist_template_skills (template_id, skill_code) SELECT ?, code FROM skills WHERE code = ?", id, code);
                if (n != 1) {
                    throw ApiException.unprocessable("Kỹ năng '" + code + "' không tồn tại.");
                }
            }
            events.audit(user.id(), "checklist_template.skills", "checklist_template", id, TraceFilter.of(req),
                    Map.of("skills", body.skills()));
        });
        return Map.of("templateId", id, "skills", rows.list("""
                SELECT s.code, s.name, s.is_safety_cert AS "isSafetyCert" FROM checklist_template_skills t
                JOIN skills s ON s.code = t.skill_code WHERE t.template_id = ? ORDER BY s.name""", id));
    }
}
