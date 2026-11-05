package com.maintai.manage;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.common.TraceFilter;
import com.maintai.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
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
 * Ca trực của nhân sự (V006) và nghỉ phép (V007). shift_schedules (giờ máy vận hành) không đổi.
 * Trưởng ca chỉ xếp ca/ghi nghỉ cho khu mình; admin mọi khu. DB chặn: trùng giờ (EXCLUDE), sai vai trò,
 * người bị khoá / đang nghỉ (MA423).
 */
@RestController
@RequestMapping("/api")
@Profile("api")
@Validated
public class ShiftController {
    private static final String SHIFT_SQL = """
            SELECT s.id, s.area_id, a.code AS "areaCode", a.name AS area, s.work_date AS date, d.code AS "shiftCode",
                   d.name AS "shiftName", to_char(d.start_time, 'HH24:MI') AS "startTime", to_char(d.end_time, 'HH24:MI') AS "endTime",
                   s.starts_at AS "startsAt", s.ends_at AS "endsAt",
                   CASE WHEN now() < s.starts_at THEN 'PLANNED' WHEN now() < s.ends_at THEN 'ACTIVE' ELSE 'ENDED' END AS status,
                   h.id IS NOT NULL AS "handedOver"
            FROM shifts s
            JOIN areas a ON a.id = s.area_id
            JOIN shift_definitions d ON d.id = s.shift_definition_id
            LEFT JOIN shift_handovers h ON h.shift_id = s.id""";

    private static final String MEMBERS_SQL = """
            SELECT sm.shift_id, u.id AS "userId", u.full_name AS name, sm.role_in_shift AS role, u.employee_code AS "employeeCode",
                   EXISTS (SELECT 1 FROM user_absences x WHERE x.user_id = u.id AND s.work_date BETWEEN x.starts_on AND x.ends_on) AS absent
            FROM shift_members sm JOIN users u ON u.id = sm.user_id JOIN shifts s ON s.id = sm.shift_id
            WHERE sm.shift_id = ANY(?::bigint[]) ORDER BY sm.role_in_shift DESC, u.full_name""";

    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;

    public ShiftController(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
    }

    private List<Map<String, Object>> withMembers(List<Map<String, Object>> shifts) {
        if (shifts.isEmpty()) {
            return shifts;
        }
        String ids = shifts.stream().map(s -> String.valueOf(s.get("id"))).collect(Collectors.joining(",", "{", "}"));
        Map<Long, List<Map<String, Object>>> byShift = new LinkedHashMap<>();
        for (Map<String, Object> m : rows.list(MEMBERS_SQL, ids)) {
            long sid = ((Number) m.remove("shift_id")).longValue();
            byShift.computeIfAbsent(sid, k -> new ArrayList<>()).add(m);
        }
        return shifts.stream().map(s -> {
            Map<String, Object> out = new LinkedHashMap<>(s);
            out.remove("area_id");
            out.put("members", byShift.getOrDefault(((Number) s.get("id")).longValue(), List.of()));
            return out;
        }).toList();
    }

    private Map<String, Object> shiftRow(long id) {
        return rows.require("ca trực", SHIFT_SQL + " WHERE s.id = ?", id);
    }

    private Map<String, Object> shiftDetail(long id) {
        Map<String, Object> out = new LinkedHashMap<>(withMembers(List.of(shiftRow(id))).get(0));
        out.put("handover", rows.one("""
                SELECT h.note, h.open_items AS "openItems", h.created_at AS "createdAt", hb.full_name AS "handedBy",
                       rb.full_name AS "receivedBy"
                FROM shift_handovers h JOIN users hb ON hb.id = h.handed_by LEFT JOIN users rb ON rb.id = h.received_by
                WHERE h.shift_id = ?""", id));
        return out;
    }

    private int areaId(String code) {
        Integer id = jdbc.query("SELECT id FROM areas WHERE code = ? OR name = ?", rs -> rs.next() ? rs.getInt(1) : null, code, code);
        if (id == null) {
            throw ApiException.unprocessable("Khu '" + code + "' không tồn tại.");
        }
        return id;
    }

    private static void requireRange(LocalDate from, LocalDate to) {
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) > 62) {
            throw ApiException.unprocessable("Khoảng ngày không hợp lệ (tối đa 62 ngày).");
        }
    }

    // ================================================================ mẫu ca
    @GetMapping("/shift-definitions")
    public List<Map<String, Object>> definitions(CurrentUser user) {
        return rows.list("""
                SELECT id, code, name, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
                       retired_at IS NOT NULL AS retired
                FROM shift_definitions ORDER BY retired_at IS NOT NULL, start_time""");
    }

    public record DefinitionIn(@NotNull @Pattern(regexp = "[A-Z0-9]{2,8}") String code, @NotBlank @Size(max = 40) String name,
                               @NotNull @Pattern(regexp = "([01][0-9]|2[0-3]):[0-5][0-9]") String startTime,
                               @NotNull @Pattern(regexp = "([01][0-9]|2[0-3]):[0-5][0-9]") String endTime) {}

    @PostMapping("/shift-definitions")
    @ResponseStatus(HttpStatus.CREATED)
    public List<Map<String, Object>> createDefinition(@Valid @RequestBody DefinitionIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        if (body.startTime().equals(body.endTime())) {
            throw ApiException.unprocessable("Giờ bắt đầu và kết thúc phải khác nhau.");
        }
        tx.executeWithoutResult(s -> {
            jdbc.update("INSERT INTO shift_definitions (code, name, start_time, end_time) VALUES (?, ?, ?::time, ?::time)",
                    body.code(), body.name().trim(), body.startTime(), body.endTime());
            events.audit(user.id(), "shift_definition.create", "shift_definition", body.code(), TraceFilter.of(req), Map.of());
        });
        return definitions(user);
    }

    // ================================================================ lịch ca
    @GetMapping("/shifts")
    public List<Map<String, Object>> shifts(@RequestParam LocalDate from, @RequestParam LocalDate to,
                                            @RequestParam(required = false) String area, CurrentUser user) {
        user.requireRole(CurrentUser.SUPERVISOR_ROLES);
        requireRange(from, to);
        return area == null || area.isBlank()
                ? withMembers(rows.list(SHIFT_SQL + " WHERE s.work_date BETWEEN ? AND ? ORDER BY s.work_date, a.code, s.starts_at", from, to))
                : withMembers(rows.list(SHIFT_SQL + " WHERE s.work_date BETWEEN ? AND ? AND s.area_id = ? ORDER BY s.work_date, s.starts_at",
                        from, to, areaId(area)));
    }

    @GetMapping("/shifts/{id}")
    public Map<String, Object> shift(@PathVariable long id, CurrentUser user) {
        user.requireRole(CurrentUser.SUPERVISOR_ROLES);
        return shiftDetail(id);
    }

    /** Ca của chính mình (KTV và mọi vai trò) + các ngày nghỉ trong khoảng. */
    @GetMapping("/shifts/mine")
    public Map<String, Object> mine(@RequestParam LocalDate from, @RequestParam LocalDate to, CurrentUser user) {
        requireRange(from, to);
        List<Map<String, Object>> shifts = withMembers(rows.list(SHIFT_SQL
                + " WHERE s.work_date BETWEEN ? AND ?"
                + " AND EXISTS (SELECT 1 FROM shift_members m WHERE m.shift_id = s.id AND m.user_id = ?)"
                + " ORDER BY s.starts_at", from, to, user.id()));
        List<Map<String, Object>> absences = rows.list("""
                SELECT id, starts_on AS "startsOn", ends_on AS "endsOn", reason, note FROM user_absences
                WHERE user_id = ? AND ends_on >= ? AND starts_on <= ? ORDER BY starts_on""", user.id(), from, to);
        return Map.of("shifts", shifts, "absences", absences);
    }

    public record ShiftIn(@NotBlank @Size(max = 8) String areaCode, @NotNull LocalDate date, @NotBlank @Size(max = 8) String shiftCode,
                          Long leadId, @Size(max = 30) List<@NotNull Long> techIds) {}

    public record MembersIn(Long leadId, @Size(max = 30) List<@NotNull Long> techIds) {}

    /** Báo trước người bị trùng giờ (EXCLUDE ở DB vẫn là lớp chặn cuối). */
    private void requireNoOverlap(long shiftId, List<Long> userIds) {
        if (userIds.isEmpty()) {
            return;
        }
        String ids = userIds.stream().map(String::valueOf).collect(Collectors.joining(",", "{", "}"));
        List<String> clashes = rows.list("""
                SELECT u.full_name AS name, d.name AS shift, a.name AS area, to_char(s2.work_date, 'DD/MM') AS day
                FROM shift_members sm
                JOIN shifts s2 ON s2.id = sm.shift_id
                JOIN shift_definitions d ON d.id = s2.shift_definition_id
                JOIN areas a ON a.id = s2.area_id
                JOIN users u ON u.id = sm.user_id
                WHERE sm.user_id = ANY(?::bigint[]) AND sm.shift_id <> ?
                  AND sm.period && (SELECT tstzrange(starts_at, ends_at) FROM shifts WHERE id = ?)""", ids, shiftId, shiftId)
                .stream().map(r -> r.get("name") + " đã trực " + r.get("shift") + " " + r.get("area") + " ngày " + r.get("day")).toList();
        if (!clashes.isEmpty()) {
            throw ApiException.conflict("Trùng giờ: " + String.join("; ", clashes) + ".");
        }
    }

    private void replaceMembers(long shiftId, Long leadId, List<Long> techIds) {
        List<Long> techs = techIds == null ? List.of() : techIds;
        Set<Long> all = new HashSet<>(techs);
        if (all.size() != techs.size() || (leadId != null && all.contains(leadId))) {
            throw ApiException.unprocessable("Một người chỉ xuất hiện một lần trong ca.");
        }
        List<Long> everyone = new ArrayList<>(techs);
        if (leadId != null) {
            everyone.add(leadId);
        }
        requireNoOverlap(shiftId, everyone);
        jdbc.update("DELETE FROM shift_members WHERE shift_id = ?", shiftId);
        if (leadId != null) {
            jdbc.update("INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (?, ?, 'LEAD')", shiftId, leadId);
        }
        for (Long t : techs) {
            jdbc.update("INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (?, ?, 'TECH')", shiftId, t);
        }
    }

    @PostMapping("/shifts")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createShift(@Valid @RequestBody ShiftIn body, CurrentUser user, HttpServletRequest req) {
        int area = areaId(body.areaCode());
        user.requireAreaManager(area);
        Long id = tx.execute(s -> {
            Map<String, Object> def = rows.require("mẫu ca " + body.shiftCode(),
                    "SELECT id FROM shift_definitions WHERE code = ? AND retired_at IS NULL", body.shiftCode());
            Map<String, Object> row = jdbc.queryForMap("""
                    INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by) VALUES (?, ?, ?, ?)
                    RETURNING id, ends_at <= now() AS ended""", area, def.get("id"), body.date(), user.id());
            if (Boolean.TRUE.equals(row.get("ended"))) {
                throw ApiException.unprocessable("Không xếp được ca đã kết thúc.");
            }
            long sid = ((Number) row.get("id")).longValue();
            replaceMembers(sid, body.leadId(), body.techIds());
            events.audit(user.id(), "shift.create", "shift", sid, TraceFilter.of(req),
                    Map.of("area", body.areaCode(), "date", body.date().toString(), "shift", body.shiftCode()));
            return sid;
        });
        events.notify(Map.of("type", "shift.updated", "shiftId", id));
        return shiftDetail(id);
    }

    @PutMapping("/shifts/{id}/members")
    public Map<String, Object> setMembers(@PathVariable long id, @Valid @RequestBody MembersIn body, CurrentUser user,
                                          HttpServletRequest req) {
        Map<String, Object> sh = shiftRow(id);
        user.requireAreaManager(((Number) sh.get("area_id")).intValue());
        if ("ENDED".equals(sh.get("status")) || Boolean.TRUE.equals(sh.get("handedOver"))) {
            throw ApiException.conflict("Ca đã kết thúc hoặc đã bàn giao, không sửa được người trực.");
        }
        tx.executeWithoutResult(s -> {
            replaceMembers(id, body.leadId(), body.techIds());
            events.audit(user.id(), "shift.members", "shift", id, TraceFilter.of(req),
                    Map.of("lead", String.valueOf(body.leadId()), "techs", body.techIds() == null ? List.of() : body.techIds()));
        });
        events.notify(Map.of("type", "shift.updated", "shiftId", id));
        return shiftDetail(id);
    }

    @DeleteMapping("/shifts/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteShift(@PathVariable long id, CurrentUser user, HttpServletRequest req) {
        Map<String, Object> sh = shiftRow(id);
        user.requireAreaManager(((Number) sh.get("area_id")).intValue());
        if (!"PLANNED".equals(sh.get("status"))) {
            throw ApiException.conflict("Chỉ xoá được ca chưa bắt đầu.");
        }
        tx.executeWithoutResult(s -> {
            jdbc.update("DELETE FROM shifts WHERE id = ?", id);
            events.audit(user.id(), "shift.delete", "shift", id, TraceFilter.of(req),
                    Map.of("area", sh.get("areaCode"), "date", String.valueOf(sh.get("date")), "shift", sh.get("shiftCode")));
        });
    }

    public record CopyWeekIn(@Size(max = 8) String areaCode, @NotNull LocalDate fromWeekStart, @NotNull LocalDate toWeekStart) {}

    /**
     * Sao chép lịch một tuần sang tuần khác. Bỏ qua ca đã có ở tuần đích, ca đã kết thúc, và người bị khoá /
     * đang nghỉ / trùng giờ ở ngày đích (trả về danh sách bị bỏ qua thay vì làm hỏng cả lần sao chép).
     */
    @PostMapping("/shifts/copy-week")
    public Map<String, Object> copyWeek(@Valid @RequestBody CopyWeekIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        if (body.fromWeekStart().getDayOfWeek() != DayOfWeek.MONDAY || body.toWeekStart().getDayOfWeek() != DayOfWeek.MONDAY) {
            throw ApiException.unprocessable("Ngày bắt đầu tuần phải là thứ Hai.");
        }
        if (body.fromWeekStart().equals(body.toWeekStart())) {
            throw ApiException.unprocessable("Tuần nguồn và tuần đích phải khác nhau.");
        }
        Integer onlyArea;
        if (body.areaCode() != null && !body.areaCode().isBlank()) {
            onlyArea = areaId(body.areaCode());
            user.requireAreaManager(onlyArea);
        } else if (user.isAdmin()) {
            onlyArea = null;
        } else {
            onlyArea = user.homeAreaId();
            if (onlyArea == null) {
                throw ApiException.forbidden("Bạn chưa được gán khu phụ trách.");
            }
        }
        long shiftDays = ChronoUnit.DAYS.between(body.fromWeekStart(), body.toWeekStart());
        List<Map<String, Object>> created = new ArrayList<>();
        List<String> skipped = new ArrayList<>();
        tx.executeWithoutResult(s -> {
            List<Map<String, Object>> source = rows.list("""
                    SELECT s.id, s.area_id, s.shift_definition_id, s.work_date FROM shifts s
                    WHERE s.work_date BETWEEN ? AND ?::date + 6 AND (?::smallint IS NULL OR s.area_id = ?::smallint)
                    ORDER BY s.work_date, s.starts_at""", body.fromWeekStart(), body.fromWeekStart(), onlyArea, onlyArea);
            for (Map<String, Object> src : source) {
                LocalDate target = ((LocalDate) src.get("work_date")).plusDays(shiftDays);
                Map<String, Object> ins = rows.one("""
                        INSERT INTO shifts (area_id, shift_definition_id, work_date, created_by) VALUES (?, ?, ?, ?)
                        ON CONFLICT DO NOTHING RETURNING id, ends_at <= now() AS ended""",
                        src.get("area_id"), src.get("shift_definition_id"), target, user.id());
                if (ins == null) {
                    continue; // tuần đích đã có ca này
                }
                long sid = ((Number) ins.get("id")).longValue();
                if (Boolean.TRUE.equals(ins.get("ended"))) {
                    jdbc.update("DELETE FROM shifts WHERE id = ?", sid);
                    continue;
                }
                int copied = 0;
                for (Map<String, Object> m : rows.list("""
                        SELECT sm.user_id, sm.role_in_shift, u.full_name,
                               u.disabled_at IS NOT NULL AS disabled,
                               EXISTS (SELECT 1 FROM user_absences a WHERE a.user_id = u.id AND ? BETWEEN a.starts_on AND a.ends_on) AS absent,
                               EXISTS (SELECT 1 FROM shift_members o WHERE o.user_id = u.id
                                       AND o.period && (SELECT tstzrange(starts_at, ends_at) FROM shifts WHERE id = ?)) AS busy
                        FROM shift_members sm JOIN users u ON u.id = sm.user_id WHERE sm.shift_id = ?""",
                        target, sid, src.get("id"))) {
                    String reason = Boolean.TRUE.equals(m.get("disabled")) ? "đã bị khoá"
                            : Boolean.TRUE.equals(m.get("absent")) ? "nghỉ" : Boolean.TRUE.equals(m.get("busy")) ? "trùng ca khác" : null;
                    if (reason != null) {
                        skipped.add(m.get("full_name") + " (" + target + ": " + reason + ")");
                        continue;
                    }
                    jdbc.update("INSERT INTO shift_members (shift_id, user_id, role_in_shift) VALUES (?, ?, ?)",
                            sid, m.get("user_id"), m.get("role_in_shift"));
                    copied++;
                }
                created.add(Map.of("shiftId", sid, "date", target.toString(), "members", copied));
            }
            events.audit(user.id(), "shift.copy_week", "shift", body.toWeekStart().toString(), TraceFilter.of(req),
                    Map.of("from", body.fromWeekStart().toString(), "created", created.size(), "skipped", skipped.size()));
        });
        events.notify(Map.of("type", "shift.updated"));
        return Map.of("createdShifts", created.size(), "copiedMembers", created.stream().mapToInt(c -> (int) c.get("members")).sum(),
                "skipped", skipped);
    }

    // ================================================================ ca hiện tại + bàn giao
    /** Mỗi khu: ca đang diễn ra, ai đang trực (fn_on_duty, đã bỏ người nghỉ/bị khoá), việc còn mở, ca kế tiếp. */
    @GetMapping("/shifts/current")
    public List<Map<String, Object>> current(CurrentUser user) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> a : rows.list("SELECT id, code, name FROM areas ORDER BY code")) {
            int area = ((Number) a.get("id")).intValue();
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("areaCode", a.get("code"));
            item.put("area", a.get("name"));
            Map<String, Object> cur = rows.one(SHIFT_SQL + " WHERE s.area_id = ? AND now() >= s.starts_at AND now() < s.ends_at ORDER BY s.starts_at LIMIT 1", area);
            if (cur != null) {
                cur = new LinkedHashMap<>(cur);
                cur.remove("area_id");
            }
            item.put("shift", cur);
            item.put("onDuty", rows.list("""
                    SELECT d.user_id AS "userId", u.full_name AS name, d.role_in_shift AS role
                    FROM fn_on_duty(?::smallint, now()) d JOIN users u ON u.id = d.user_id
                    ORDER BY d.role_in_shift DESC, u.full_name""", area));
            item.put("openAlerts", jdbc.queryForObject("""
                    SELECT count(*)::int FROM alerts x JOIN machines m ON m.id = x.machine_id
                    WHERE m.area_id = ? AND x.status NOT IN ('RESOLVED', 'FALSE_ALARM')""", Integer.class, area));
            item.put("openWorkOrders", jdbc.queryForObject("""
                    SELECT count(*)::int FROM work_orders WHERE assigned_area_id = ? AND status IN ('PENDING_ACCEPT', 'IN_PROGRESS')""",
                    Integer.class, area));
            Map<String, Object> next = rows.one("""
                    SELECT s.work_date AS date, d.name AS "shiftName", s.starts_at AS "startsAt" FROM shifts s
                    JOIN shift_definitions d ON d.id = s.shift_definition_id
                    WHERE s.area_id = ? AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1""", area);
            item.put("nextShift", next);
            out.add(item);
        }
        return out;
    }

    public record HandoverIn(@NotBlank @Size(max = 4000) String note, Long receivedById) {}

    @PostMapping("/shifts/{id}/handover")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> handover(@PathVariable long id, @Valid @RequestBody HandoverIn body, CurrentUser user,
                                        HttpServletRequest req) {
        Map<String, Object> sh = shiftRow(id);
        int area = ((Number) sh.get("area_id")).intValue();
        boolean isShiftLead = Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM shift_members WHERE shift_id = ? AND user_id = ? AND role_in_shift = 'LEAD')",
                Boolean.class, id, user.id()));
        if (!isShiftLead) {
            user.requireAreaManager(area);
        }
        if ("PLANNED".equals(sh.get("status"))) {
            throw ApiException.conflict("Ca chưa bắt đầu, chưa bàn giao được.");
        }
        if (body.receivedById() != null && body.receivedById() == user.id()) {
            throw ApiException.unprocessable("Người nhận bàn giao phải là người khác.");
        }
        tx.executeWithoutResult(s -> {
            String items = jdbc.queryForObject("""
                    SELECT coalesce(jsonb_agg(x ORDER BY x.type, x.id), '[]'::jsonb)::text FROM (
                      SELECT 'alert' AS type, q.code AS id, q.machine_code AS machine, q.status,
                             coalesce(q.failure_type_name, q.kind_name) AS label
                      FROM v_alert_queue q JOIN machines m ON m.id = q.machine_id
                      WHERE m.area_id = ? AND q.status NOT IN ('RESOLVED', 'FALSE_ALARM')
                      UNION ALL
                      SELECT 'work_order', w.code, m.code, w.status, w.title
                      FROM work_orders w JOIN machines m ON m.id = w.machine_id
                      WHERE w.assigned_area_id = ? AND w.status IN ('PENDING_ACCEPT', 'IN_PROGRESS')
                    ) x""", String.class, area, area);
            jdbc.update("""
                    INSERT INTO shift_handovers (shift_id, handed_by, received_by, note, open_items, trace_id)
                    VALUES (?, ?, ?, ?, ?::jsonb, ?)""", id, user.id(), body.receivedById(), body.note().trim(), items, TraceFilter.of(req));
            events.audit(user.id(), "shift.handover", "shift", id, TraceFilter.of(req),
                    Map.of("receivedBy", String.valueOf(body.receivedById())));
            events.notify(Map.of("type", "shift.updated", "shiftId", id));
        });
        return shiftDetail(id);
    }

    // ================================================================ nghỉ phép (V007)
    @GetMapping("/absences")
    public List<Map<String, Object>> absences(@RequestParam LocalDate from, @RequestParam LocalDate to, CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        requireRange(from, to);
        return rows.list("""
                SELECT x.id, u.id AS "userId", u.full_name AS name, a.code AS "areaCode", a.name AS area,
                       x.starts_on AS "startsOn", x.ends_on AS "endsOn", x.reason, x.note, c.full_name AS "createdBy"
                FROM user_absences x JOIN users u ON u.id = x.user_id LEFT JOIN areas a ON a.id = u.home_area_id
                JOIN users c ON c.id = x.created_by
                WHERE x.ends_on >= ? AND x.starts_on <= ? AND (? OR u.home_area_id = ?)
                ORDER BY x.starts_on, u.full_name""", from, to, user.isAdmin(), user.homeAreaId());
    }

    public record AbsenceIn(@NotNull Long userId, @NotNull LocalDate startsOn, @NotNull LocalDate endsOn,
                            @NotNull @Pattern(regexp = "LEAVE|SICK|TRAINING|OTHER") String reason, @Size(max = 500) String note) {}

    /** Ghi nghỉ và gỡ người đó khỏi các ca CHƯA bắt đầu trong khoảng nghỉ. */
    @PostMapping("/absences")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createAbsence(@Valid @RequestBody AbsenceIn body, CurrentUser user, HttpServletRequest req) {
        if (body.endsOn().isBefore(body.startsOn())) {
            throw ApiException.unprocessable("Ngày kết thúc nghỉ phải sau ngày bắt đầu.");
        }
        Map<String, Object> target = rows.require("người dùng", "SELECT id, home_area_id FROM users WHERE id = ?", body.userId());
        if (target.get("home_area_id") == null) {
            user.requireRole("admin");
        } else {
            user.requireAreaManager(((Number) target.get("home_area_id")).intValue());
        }
        Map<String, Object> result = tx.execute(s -> {
            Long aid = jdbc.queryForObject("""
                    INSERT INTO user_absences (user_id, starts_on, ends_on, reason, note, created_by)
                    VALUES (?, ?, ?, ?, ?, ?) RETURNING id""", Long.class,
                    body.userId(), body.startsOn(), body.endsOn(), body.reason(),
                    body.note() == null || body.note().isBlank() ? null : body.note().trim(), user.id());
            int removed = jdbc.update("""
                    DELETE FROM shift_members sm USING shifts s
                    WHERE sm.shift_id = s.id AND sm.user_id = ? AND s.work_date BETWEEN ? AND ? AND s.starts_at > now()""",
                    body.userId(), body.startsOn(), body.endsOn());
            events.audit(user.id(), "absence.create", "user", body.userId(), TraceFilter.of(req),
                    Map.of("from", body.startsOn().toString(), "to", body.endsOn().toString(), "reason", body.reason(),
                            "removedFromShifts", removed));
            return Map.<String, Object>of("id", aid, "removedFromShifts", removed);
        });
        events.notify(Map.of("type", "shift.updated"));
        return result;
    }

    @DeleteMapping("/absences/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteAbsence(@PathVariable long id, CurrentUser user, HttpServletRequest req) {
        Map<String, Object> x = rows.require("lượt nghỉ", """
                SELECT x.user_id, u.home_area_id FROM user_absences x JOIN users u ON u.id = x.user_id WHERE x.id = ?""", id);
        if (x.get("home_area_id") == null) {
            user.requireRole("admin");
        } else {
            user.requireAreaManager(((Number) x.get("home_area_id")).intValue());
        }
        tx.executeWithoutResult(s -> {
            jdbc.update("DELETE FROM user_absences WHERE id = ?", id);
            events.audit(user.id(), "absence.delete", "user", x.get("user_id"), TraceFilter.of(req), Map.of("absence", id));
        });
    }
}
