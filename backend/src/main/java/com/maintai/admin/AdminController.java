package com.maintai.admin;

import com.maintai.common.ApiException;
import com.maintai.common.Events;
import com.maintai.common.Rows;
import com.maintai.common.TraceFilter;
import com.maintai.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * CRUD danh mục và CMMS-lite. Không xoá cứng: FK không cascade và nhiều bảng là lịch sử, nên "xoá" = đánh dấu ngừng
 * dùng (machines.decommissioned_on, checklist_templates.retired_at, pm_plans.retired_at). Người dùng chỉ đọc qua API:
 * chỉ vai trò chủ sở hữu DB ghi được bảng users (db/README.md mục 5).
 */
@RestController
@RequestMapping("/api")
@Profile("api")
@Validated
public class AdminController {
    private final JdbcTemplate jdbc;
    private final Rows rows;
    private final TransactionTemplate tx;
    private final Events events;

    public AdminController(JdbcTemplate jdbc, Rows rows, TransactionTemplate tx, Events events) {
        this.jdbc = jdbc;
        this.rows = rows;
        this.tx = tx;
        this.events = events;
    }

    private static UUID trace(HttpServletRequest req) {
        return TraceFilter.of(req);
    }

    // ================================================================ khu
    public record AreaIn(@NotNull @Pattern(regexp = "[A-Z0-9]{1,8}") String code, @NotBlank @Size(max = 64) String name) {}

    @GetMapping("/areas")
    public List<Map<String, Object>> areas(CurrentUser user) {
        return rows.list("""
                SELECT a.id, a.code, a.name, count(m.id) FILTER (WHERE m.decommissioned_on IS NULL) AS "machineCount"
                FROM areas a LEFT JOIN machines m ON m.area_id = a.id GROUP BY a.id ORDER BY a.code""");
    }

    @PostMapping("/areas")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createArea(@Valid @RequestBody AreaIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        return tx.execute(s -> {
            Map<String, Object> row = rows.one("INSERT INTO areas (code, name) VALUES (?, ?) RETURNING id, code, name",
                    body.code(), body.name());
            events.audit(user.id(), "area.create", "area", row.get("id"), trace(req), Map.of("code", body.code(), "name", body.name()));
            return row;
        });
    }

    @PutMapping("/areas/{id}")
    public Map<String, Object> updateArea(@PathVariable int id, @Valid @RequestBody AreaIn body, CurrentUser user,
                                          HttpServletRequest req) {
        user.requireRole("admin");
        Map<String, Object> cur = rows.require("khu", """
                SELECT a.code, (SELECT count(*) FROM machines m WHERE m.area_id = a.id)::int AS machines
                FROM areas a WHERE a.id = ?""", id);
        if (!body.code().equals(cur.get("code")) && ((Number) cur.get("machines")).intValue() > 0) {
            throw ApiException.conflict("Mã khu " + cur.get("code") + " là một phần của mã máy (ví dụ CNC"
                    + cur.get("code") + "0001) nên không đổi được khi khu đã có máy. Chỉ đổi tên khu.");
        }
        return tx.execute(s -> {
            Map<String, Object> row = rows.require("khu", "UPDATE areas SET code = ?, name = ? WHERE id = ? RETURNING id, code, name",
                    body.code(), body.name(), id);
            events.audit(user.id(), "area.update", "area", id, trace(req), Map.of("code", body.code(), "name", body.name()));
            return row;
        });
    }

    // ================================================================ máy (status chỉ đổi qua hot path)
    private static final String MACHINE_SQL = """
            SELECT m.id, m.code, a.code AS "areaCode", a.name AS area, m.machine_type_code AS "machineType",
                   m.commissioned_on AS "commissionedOn", m.decommissioned_on AS "decommissionedOn",
                   m.status, m.status_changed_at AS "statusChangedAt",
                   m.name, m.manufacturer, m.model, m.serial_no AS "serialNo", m.location_note AS "locationNote",
                   m.notes, m.criticality, m.layout_bay AS bay, m.layout_slot AS slot,
                   (SELECT count(*) FROM alerts x WHERE x.machine_id = m.id AND x.status NOT IN ('RESOLVED', 'FALSE_ALARM'))::int AS "openAlerts",
                   (SELECT count(*) FROM work_orders x WHERE x.machine_id = m.id AND x.status IN ('PENDING_ACCEPT', 'IN_PROGRESS'))::int AS "openWorkOrders"
            FROM machines m JOIN areas a ON a.id = m.area_id""";

    /**
     * Trường hồ sơ (V005). Chuỗi rỗng khi sửa = xoá giá trị.
     * Mã máy do backend cấp (V008): {@code kind} + mã khu + số thứ tự 4 chữ số, ví dụ CNC + A + 0013 = CNCA0013.
     * bay/slot = dãy và vị trí trong dãy trên mặt bằng khu; bỏ trống = chưa xếp vị trí.
     */
    public record MachineIn(@Pattern(regexp = "[A-Z]{2,6}") String kind, @NotBlank @Size(max = 8) String areaCode,
                            @NotNull @Pattern(regexp = "[LMH]") String machineType, LocalDate commissionedOn,
                            @Size(max = 120) String name, @Size(max = 80) String manufacturer, @Size(max = 80) String model,
                            @Size(max = 60) String serialNo, @Size(max = 200) String locationNote, @Size(max = 2000) String notes,
                            @Pattern(regexp = "[ABC]") String criticality,
                            @Positive @Max(20) Integer bay, @Positive @Max(40) Integer slot) {}

    /** Đổi khu = cấp mã mới theo khu mới. bay = slot = 0: bỏ vị trí (máy về nhóm "chưa xếp vị trí"). */
    public record MachineUpdate(@Size(max = 8) String areaCode, @Pattern(regexp = "[LMH]") String machineType,
                                LocalDate commissionedOn, LocalDate decommissionedOn,
                                @Size(max = 120) String name, @Size(max = 80) String manufacturer, @Size(max = 80) String model,
                                @Size(max = 60) String serialNo, @Size(max = 200) String locationNote,
                                @Size(max = 2000) String notes, @Pattern(regexp = "[ABC]") String criticality,
                                @PositiveOrZero @Max(20) Integer bay, @PositiveOrZero @Max(40) Integer slot) {}

    public static final String DEFAULT_MACHINE_KIND = "CNC";

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static void requireLayoutPair(Integer bay, Integer slot) {
        if ((bay == null) != (slot == null) || (bay != null && (bay == 0) != (slot == 0))) {
            throw ApiException.unprocessable("Vị trí máy cần đủ cả dãy và vị trí trong dãy.");
        }
    }

    /** Mã kế tiếp cho cặp (loại, khu). Tính cả máy đã ngừng để không cấp lại mã cũ. Gọi trong giao dịch. */
    private String nextMachineCode(String kind, String areaCode) {
        String prefix = kind + areaCode;
        // Hai yêu cầu tạo song song cùng tiền tố xếp hàng thay vì cùng lấy một số rồi vấp UNIQUE.
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtext('machine-code:' || ?))::text", String.class, prefix);
        Integer last = jdbc.queryForObject("""
                SELECT coalesce(max(right(code, 4)::int), 0) FROM machines
                WHERE left(code, length(?)) = ? AND code ~ '^[A-Z]{2,6}[A-Z0-9]{1,8}[0-9]{4}$' AND length(code) = length(?) + 4""",
                Integer.class, prefix, prefix, prefix);
        if (last >= 9999) {
            throw ApiException.conflict("Đã hết số thứ tự cho mã " + prefix + "xxxx.");
        }
        return prefix + String.format("%04d", last + 1);
    }

    /** Loại máy = phần chữ đứng trước mã khu trong mã máy (CNCA0004, khu A -> CNC). */
    static String machineKind(String code, String areaCode) {
        String head = code.length() > 4 ? code.substring(0, code.length() - 4) : code;
        if (head.endsWith(areaCode) && head.length() > areaCode.length()) {
            return head.substring(0, head.length() - areaCode.length());
        }
        String letters = head.replaceAll("[^A-Z].*$", "");
        return letters.length() >= 2 ? letters : DEFAULT_MACHINE_KIND;
    }

    /** Báo rõ máy đang chiếm ô thay vì lỗi UNIQUE chung chung (index machines_layout_uq vẫn là chốt chặn cuối). */
    private void requireSlotFree(String areaCode, int bay, int slot, Object exceptMachineId) {
        Map<String, Object> taken = rows.one("""
                SELECT m.code FROM machines m JOIN areas a ON a.id = m.area_id
                WHERE a.code = ? AND m.layout_bay = ? AND m.layout_slot = ? AND m.decommissioned_on IS NULL
                  AND m.id IS DISTINCT FROM CAST(? AS bigint)""", areaCode, bay, slot, exceptMachineId);
        if (taken != null) {
            throw ApiException.conflict("Dãy " + bay + ", vị trí " + slot + " của khu " + areaCode
                    + " đang có máy " + taken.get("code") + ".");
        }
    }

    @GetMapping("/admin/machines")
    public List<Map<String, Object>> adminMachines(@RequestParam(defaultValue = "false") boolean includeDecommissioned,
                                                   CurrentUser user) {
        user.requireRole(CurrentUser.SUPERVISOR_ROLES);
        return rows.list(MACHINE_SQL + (includeDecommissioned ? "" : " WHERE m.decommissioned_on IS NULL") + " ORDER BY m.code");
    }

    /** Hồ sơ máy: thông tin + việc đang mở + kế hoạch PM + cảnh báo gần đây + lịch sử trạng thái. */
    @GetMapping("/admin/machines/{code}")
    public Map<String, Object> machineProfile(@PathVariable String code, CurrentUser user) {
        user.requireRole(CurrentUser.SUPERVISOR_ROLES);
        Map<String, Object> m = new LinkedHashMap<>(rows.require("máy " + code, MACHINE_SQL + " WHERE m.code = ?", code));
        Object id = m.get("id");
        m.put("workOrders", rows.list("""
                SELECT w.code AS id, w.title, w.status, w.origin, w.priority, w.created_at AS "createdAt",
                       w.completed_at AS "completedAt", u.full_name AS assignee
                FROM work_orders w LEFT JOIN users u ON u.id = w.assignee_user_id
                WHERE w.machine_id = ? ORDER BY w.created_at DESC LIMIT 20""", id));
        m.put("alerts", rows.list("""
                SELECT q.code AS id, q.kind, q.status, q.failure_type_code AS "failureType", q.opened_at AS "openedAt",
                       q.peak_risk::float8 AS "peakRisk"
                FROM v_alert_queue q WHERE q.machine_id = ? ORDER BY q.opened_at DESC LIMIT 20""", id));
        m.put("pmPlans", rows.list(PM_SQL + " WHERE p.machine_id = ? AND p.retired_at IS NULL ORDER BY d.next_due_on", id));
        m.put("statusHistory", rows.list("""
                SELECT from_status AS "from", to_status AS "to", reason, created_at AS "at"
                FROM machine_status_events WHERE machine_id = ? ORDER BY created_at DESC LIMIT 20""", id));
        return m;
    }

    @PostMapping("/admin/machines")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createMachine(@Valid @RequestBody MachineIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        requireLayoutPair(body.bay(), body.slot());
        rows.require("khu " + body.areaCode(), "SELECT 1 FROM areas WHERE code = ?", body.areaCode());
        String kind = body.kind() == null ? DEFAULT_MACHINE_KIND : body.kind();
        Object id = tx.execute(s -> {
            if (body.bay() != null) {
                requireSlotFree(body.areaCode(), body.bay(), body.slot(), null);
            }
            String code = nextMachineCode(kind, body.areaCode());
            Map<String, Object> row = rows.require("khu " + body.areaCode(), """
                    INSERT INTO machines (code, area_id, machine_type_code, commissioned_on, name, manufacturer, model,
                                          serial_no, location_note, notes, criticality, layout_bay, layout_slot)
                    SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM areas WHERE code = ? RETURNING id""",
                    code, body.machineType(), body.commissionedOn(), blankToNull(body.name()),
                    blankToNull(body.manufacturer()), blankToNull(body.model()), blankToNull(body.serialNo()),
                    blankToNull(body.locationNote()), blankToNull(body.notes()),
                    body.criticality() == null ? "B" : body.criticality(), body.bay(), body.slot(), body.areaCode());
            events.audit(user.id(), "machine.create", "machine", row.get("id"), trace(req), Map.of("code", code));
            return row.get("id");
        });
        return rows.one(MACHINE_SQL + " WHERE m.id = ?", id);
    }

    @PutMapping("/admin/machines/{code}")
    public Map<String, Object> updateMachine(@PathVariable String code, @Valid @RequestBody MachineUpdate body,
                                             CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        requireLayoutPair(body.bay(), body.slot());
        Map<String, Object> cur = rows.require("máy " + code, MACHINE_SQL + " WHERE m.code = ?", code);
        String curArea = (String) cur.get("areaCode");
        boolean moveArea = body.areaCode() != null && !body.areaCode().equals(curArea);
        if (moveArea) {
            rows.require("khu " + body.areaCode(), "SELECT 1 FROM areas WHERE code = ?", body.areaCode());
        }
        String targetArea = moveArea ? body.areaCode() : curArea;
        // Sang khu khác mà không chỉ định ô mới -> bỏ vị trí cũ (ô cũ thuộc khu cũ).
        Integer bay = body.bay() != null ? body.bay() : moveArea ? Integer.valueOf(0) : null;
        Integer slot = body.slot() != null ? body.slot() : moveArea ? Integer.valueOf(0) : null;

        List<String> sets = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        if (moveArea) {
            sets.add("area_id = (SELECT id FROM areas WHERE code = ?)");
            args.add(body.areaCode());
        }
        if (bay != null) {
            sets.add("layout_bay = ?");
            args.add(bay == 0 ? null : bay);
            sets.add("layout_slot = ?");
            args.add(slot == 0 ? null : slot);
        }
        if (body.machineType() != null) {
            sets.add("machine_type_code = ?");
            args.add(body.machineType());
        }
        if (body.commissionedOn() != null) {
            sets.add("commissioned_on = ?");
            args.add(body.commissionedOn());
        }
        if (body.decommissionedOn() != null) {
            sets.add("decommissioned_on = ?");
            args.add(body.decommissionedOn());
        }
        Map<String, String> text = new LinkedHashMap<>();
        text.put("name", body.name());
        text.put("manufacturer", body.manufacturer());
        text.put("model", body.model());
        text.put("serial_no", body.serialNo());
        text.put("location_note", body.locationNote());
        text.put("notes", body.notes());
        text.forEach((col, v) -> {
            if (v != null) {
                sets.add(col + " = ?");
                args.add(blankToNull(v));
            }
        });
        if (body.criticality() != null) {
            sets.add("criticality = ?");
            args.add(body.criticality());
        }
        if (sets.isEmpty()) {
            throw ApiException.unprocessable("Không có trường nào để cập nhật.");
        }
        Object id = tx.execute(s -> {
            if (bay != null && bay > 0) {
                requireSlotFree(targetArea, bay, slot, cur.get("id"));
            }
            Map<String, Object> audit = new LinkedHashMap<>();
            audit.put("code", code);
            if (moveArea) {
                // Mã máy chứa mã khu -> chuyển khu là cấp mã mới; lịch sử bám theo machines.id nên không mất.
                String newCode = nextMachineCode(machineKind(code, curArea), targetArea);
                sets.add("code = ?");
                args.add(newCode);
                audit.put("newCode", newCode);
            }
            args.add(code);
            Map<String, Object> row = rows.require("máy " + code,
                    "UPDATE machines SET " + String.join(", ", sets) + " WHERE code = ? RETURNING id", args.toArray());
            events.audit(user.id(), "machine.update", "machine", row.get("id"), trace(req), audit);
            return row.get("id");
        });
        return rows.one(MACHINE_SQL + " WHERE m.id = ?", id);
    }

    @DeleteMapping("/admin/machines/{code}")
    public Map<String, Object> decommissionMachine(@PathVariable String code, CurrentUser user, HttpServletRequest req) {
        user.requireRole("admin");
        Map<String, Object> cur = rows.require("máy " + code, MACHINE_SQL + " WHERE m.code = ?", code);
        if (((Number) cur.get("openAlerts")).intValue() > 0 || ((Number) cur.get("openWorkOrders")).intValue() > 0) {
            throw ApiException.conflict("Máy " + code + " còn " + cur.get("openAlerts") + " cảnh báo và "
                    + cur.get("openWorkOrders") + " công việc đang mở. Hãy xử lý xong trước khi ngừng sử dụng.");
        }
        Object id = tx.execute(s -> {
            Map<String, Object> row = rows.require("máy " + code + " đang hoạt động", """
                    UPDATE machines SET decommissioned_on = current_date
                    WHERE code = ? AND decommissioned_on IS NULL RETURNING id""", code);
            events.audit(user.id(), "machine.decommission", "machine", row.get("id"), trace(req), Map.of());
            return row.get("id");
        });
        return rows.one(MACHINE_SQL + " WHERE m.id = ?", id);
    }

    // ================================================================ mẫu checklist
    public record TemplateIn(@NotNull @Pattern(regexp = "[A-Z0-9_-]+") String code, @NotBlank @Size(max = 200) String title,
                             @Pattern(regexp = "TWF|HDF|PWF|OSF|RNF") String failureType,
                             @NotEmpty @Size(max = 50) List<@NotBlank @Size(max = 300) String> items) {}

    /** Sửa nhãn theo thứ tự và thêm mục mới; không bớt mục vì mục cũ có thể đã nằm trong lệnh công việc (FK). */
    public record TemplateUpdate(@Size(min = 1, max = 200) String title,
                                 @Size(min = 1, max = 50) List<@NotBlank @Size(max = 300) String> items) {}

    private Map<String, Object> template(Object id) {
        Map<String, Object> t = rows.require("mẫu checklist", """
                SELECT id, code, title, failure_type_code AS "failureType", created_at AS "createdAt", retired_at AS "retiredAt"
                FROM checklist_templates WHERE id = ?""", id);
        Map<String, Object> out = new LinkedHashMap<>(t);
        out.put("items", rows.list("SELECT id, ordinal, label FROM checklist_template_items WHERE template_id = ? ORDER BY ordinal", id));
        out.put("requiredSkills", rows.list("""
                SELECT s.code, s.name, s.is_safety_cert AS "isSafetyCert" FROM checklist_template_skills ts
                JOIN skills s ON s.code = ts.skill_code WHERE ts.template_id = ? ORDER BY s.name""", id));
        return out;
    }

    @GetMapping("/checklist-templates")
    public List<Map<String, Object>> templates(@RequestParam(defaultValue = "false") boolean includeRetired, CurrentUser user) {
        return rows.list("SELECT id FROM checklist_templates" + (includeRetired ? "" : " WHERE retired_at IS NULL") + " ORDER BY code")
                .stream().map(r -> template(r.get("id"))).toList();
    }

    @PostMapping("/checklist-templates")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createTemplate(@Valid @RequestBody TemplateIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Object id = tx.execute(s -> {
            Long tid = jdbc.queryForObject("INSERT INTO checklist_templates (code, title, failure_type_code) VALUES (?, ?, ?) RETURNING id",
                    Long.class, body.code(), body.title(), body.failureType());
            int n = 1;
            for (String label : body.items()) {
                jdbc.update("INSERT INTO checklist_template_items (template_id, ordinal, label) VALUES (?, ?, ?)", tid, n++, label.trim());
            }
            events.audit(user.id(), "checklist_template.create", "checklist_template", tid, trace(req), Map.of("code", body.code()));
            return tid;
        });
        return template(id);
    }

    @PutMapping("/checklist-templates/{id}")
    public Map<String, Object> updateTemplate(@PathVariable long id, @Valid @RequestBody TemplateUpdate body, CurrentUser user,
                                              HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        tx.executeWithoutResult(s -> {
            Map<String, Object> cur = template(id);
            if (cur.get("retiredAt") != null) {
                throw ApiException.conflict("Mẫu đã ngừng dùng.");
            }
            if (body.title() != null) {
                jdbc.update("UPDATE checklist_templates SET title = ? WHERE id = ?", body.title(), id);
            }
            if (body.items() != null) {
                if (body.items().size() < ((List<?>) cur.get("items")).size()) {
                    throw ApiException.unprocessable("Không bớt được mục của mẫu đã có; hãy ngừng dùng mẫu và tạo mẫu mới.");
                }
                int n = 1;
                for (String label : body.items()) {
                    jdbc.update("""
                            INSERT INTO checklist_template_items (template_id, ordinal, label) VALUES (?, ?, ?)
                            ON CONFLICT (template_id, ordinal) DO UPDATE SET label = EXCLUDED.label""", id, n++, label.trim());
                }
            }
            events.audit(user.id(), "checklist_template.update", "checklist_template", id, trace(req), Map.of());
        });
        return template(id);
    }

    @DeleteMapping("/checklist-templates/{id}")
    public Map<String, Object> retireTemplate(@PathVariable long id, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        tx.executeWithoutResult(s -> {
            rows.require("mẫu checklist đang dùng",
                    "UPDATE checklist_templates SET retired_at = now() WHERE id = ? AND retired_at IS NULL RETURNING id", id);
            events.audit(user.id(), "checklist_template.retire", "checklist_template", id, trace(req), Map.of());
        });
        return template(id);
    }

    // ================================================================ phụ tùng (tồn kho = tổng sổ cái chỉ-ghi-thêm)
    private static final String STOCK_SQL = """
            SELECT id, sku, name, unit, min_stock::float8 AS "minStock", on_hand::float8 AS "onHand", below_min AS "belowMin"
            FROM v_spare_part_stock""";

    public record SparePartIn(@NotBlank @Size(max = 40) String sku, @NotBlank @Size(max = 200) String name,
                              @NotBlank @Size(max = 20) String unit, @PositiveOrZero Double minStock) {}

    public record SparePartUpdate(@Size(min = 1, max = 200) String name, @Size(min = 1, max = 20) String unit,
                                  @PositiveOrZero Double minStock) {}

    /** quantity luôn dương với RECEIPT/ISSUE (ISSUE tự đổi dấu); ADJUSTMENT giữ dấu. ISSUE cần workOrderId. */
    public record MovementIn(@NotNull @Pattern(regexp = "RECEIPT|ISSUE|ADJUSTMENT") String reason, @NotNull Double quantity,
                             @Size(max = 32) String workOrderId, @Size(max = 500) String note) {}

    @GetMapping("/spare-parts")
    public List<Map<String, Object>> spareParts(CurrentUser user) {
        return rows.list(STOCK_SQL + " ORDER BY sku");
    }

    @PostMapping("/spare-parts")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createSparePart(@Valid @RequestBody SparePartIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Object id = tx.execute(s -> {
            Long pid = jdbc.queryForObject("INSERT INTO spare_parts (sku, name, unit, min_stock) VALUES (?,?,?,?) RETURNING id", Long.class,
                    body.sku(), body.name(), body.unit(), body.minStock() == null ? 0 : body.minStock());
            events.audit(user.id(), "spare_part.create", "spare_part", pid, trace(req), Map.of("sku", body.sku()));
            return pid;
        });
        return rows.one(STOCK_SQL + " WHERE id = ?", id);
    }

    @PutMapping("/spare-parts/{id}")
    public Map<String, Object> updateSparePart(@PathVariable int id, @Valid @RequestBody SparePartUpdate body, CurrentUser user,
                                               HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        List<String> sets = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        if (body.name() != null) { sets.add("name = ?"); args.add(body.name()); }
        if (body.unit() != null) { sets.add("unit = ?"); args.add(body.unit()); }
        if (body.minStock() != null) { sets.add("min_stock = ?"); args.add(body.minStock()); }
        if (sets.isEmpty()) {
            throw ApiException.unprocessable("Không có trường nào để cập nhật.");
        }
        args.add(id);
        tx.executeWithoutResult(s -> {
            rows.require("phụ tùng", "UPDATE spare_parts SET " + String.join(", ", sets) + " WHERE id = ? RETURNING id", args.toArray());
            events.audit(user.id(), "spare_part.update", "spare_part", id, trace(req), Map.of());
        });
        return rows.one(STOCK_SQL + " WHERE id = ?", id);
    }

    @GetMapping("/spare-parts/{id}/movements")
    public List<Map<String, Object>> movements(@PathVariable int id, CurrentUser user) {
        return rows.list("""
                SELECT mv.id, mv.qty_delta::float8 AS "qtyDelta", mv.reason, w.code AS "workOrderId", u.full_name AS actor,
                       mv.note, mv.created_at AS "createdAt"
                FROM spare_part_movements mv JOIN users u ON u.id = mv.actor_user_id
                LEFT JOIN work_orders w ON w.id = mv.work_order_id
                WHERE mv.spare_part_id = ? ORDER BY mv.created_at DESC, mv.id DESC""", id);
    }

    @PostMapping("/spare-parts/{id}/movements")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createMovement(@PathVariable int id, @Valid @RequestBody MovementIn body, CurrentUser user,
                                              HttpServletRequest req) {
        if (body.quantity() == 0 || !Double.isFinite(body.quantity())) {
            throw ApiException.unprocessable("Số lượng phải là số khác 0.");
        }
        if (!"ADJUSTMENT".equals(body.reason()) && body.quantity() < 0) {
            throw ApiException.unprocessable("Nhập/xuất dùng số dương; chỉ điều chỉnh mới được âm.");
        }
        if ("ADJUSTMENT".equals(body.reason())) {
            user.requireRole(CurrentUser.LEADS);
        }
        double delta = "ISSUE".equals(body.reason()) ? -body.quantity() : body.quantity();
        tx.executeWithoutResult(s -> {
            Object woId = null;
            if (body.workOrderId() != null) {
                woId = rows.require("công việc " + body.workOrderId(), "SELECT id FROM work_orders WHERE code = ?", body.workOrderId()).get("id");
            }
            // Khoá dòng phụ tùng: hai lần xuất kho đồng thời không làm tồn kho âm.
            rows.require("phụ tùng", "SELECT id FROM spare_parts WHERE id = ? FOR UPDATE", id);
            Double onHand = jdbc.queryForObject("SELECT on_hand::float8 FROM v_spare_part_stock WHERE id = ?", Double.class, id);
            if (delta < 0 && onHand + delta < 0) {
                throw ApiException.conflict("Tồn kho không đủ.");
            }
            Long mid = jdbc.queryForObject("""
                    INSERT INTO spare_part_movements (spare_part_id, qty_delta, reason, work_order_id, actor_user_id, note)
                    VALUES (?,?,?,?,?,?) RETURNING id""", Long.class,
                    id, delta, body.reason(), woId, user.id(), body.note() == null || body.note().isBlank() ? null : body.note());
            events.audit(user.id(), "spare_part.movement", "spare_part", id, trace(req),
                    Map.of("movement", mid, "reason", body.reason(), "delta", delta));
        });
        return rows.one(STOCK_SQL + " WHERE id = ?", id);
    }

    // ================================================================ kế hoạch PM
    private static final String PM_SQL = """
            SELECT p.id, m.code AS "machineId", t.code AS "templateCode", p.title, p.interval_days AS "intervalDays",
                   p.starts_on AS "startsOn", d.next_due_on AS "nextDueOn", p.retired_at AS "retiredAt"
            FROM pm_plans p JOIN machines m ON m.id = p.machine_id
            JOIN checklist_templates t ON t.id = p.checklist_template_id
            LEFT JOIN v_pm_due d ON d.pm_plan_id = p.id""";

    public record PmPlanIn(@NotBlank String machineId, @NotBlank String templateCode, @NotBlank @Size(max = 200) String title,
                           @NotNull @Positive @Max(3650) Integer intervalDays, @NotNull LocalDate startsOn) {}

    public record PmPlanUpdate(@Size(min = 1, max = 200) String title, @Positive @Max(3650) Integer intervalDays) {}

    @GetMapping("/pm-plans")
    public List<Map<String, Object>> pmPlans(CurrentUser user) {
        return rows.list(PM_SQL + " WHERE p.retired_at IS NULL ORDER BY d.next_due_on, p.id");
    }

    @PostMapping("/pm-plans")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createPmPlan(@Valid @RequestBody PmPlanIn body, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        Object id = tx.execute(s -> {
            Map<String, Object> row = rows.require("máy hoặc mẫu checklist", """
                    INSERT INTO pm_plans (machine_id, checklist_template_id, title, interval_days, starts_on, created_by)
                    SELECT m.id, t.id, ?, ?, ?, ? FROM machines m, checklist_templates t
                    WHERE m.code = ? AND t.code = ? RETURNING id""",
                    body.title(), body.intervalDays(), body.startsOn(), user.id(), body.machineId(), body.templateCode());
            events.audit(user.id(), "pm_plan.create", "pm_plan", row.get("id"), trace(req), Map.of("machine", body.machineId()));
            return row.get("id");
        });
        return rows.one(PM_SQL + " WHERE p.id = ?", id);
    }

    @PutMapping("/pm-plans/{id}")
    public Map<String, Object> updatePmPlan(@PathVariable int id, @Valid @RequestBody PmPlanUpdate body, CurrentUser user,
                                            HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        List<String> sets = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        if (body.title() != null) { sets.add("title = ?"); args.add(body.title()); }
        if (body.intervalDays() != null) { sets.add("interval_days = ?"); args.add(body.intervalDays()); }
        if (sets.isEmpty()) {
            throw ApiException.unprocessable("Không có trường nào để cập nhật.");
        }
        args.add(id);
        tx.executeWithoutResult(s -> {
            rows.require("kế hoạch PM", "UPDATE pm_plans SET " + String.join(", ", sets)
                    + " WHERE id = ? AND retired_at IS NULL RETURNING id", args.toArray());
            events.audit(user.id(), "pm_plan.update", "pm_plan", id, trace(req), Map.of());
        });
        return rows.one(PM_SQL + " WHERE p.id = ?", id);
    }

    @DeleteMapping("/pm-plans/{id}")
    public Map<String, Object> retirePmPlan(@PathVariable int id, CurrentUser user, HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        tx.executeWithoutResult(s -> {
            rows.require("kế hoạch PM", "UPDATE pm_plans SET retired_at = now() WHERE id = ? AND retired_at IS NULL RETURNING id", id);
            events.audit(user.id(), "pm_plan.retire", "pm_plan", id, trace(req), Map.of());
        });
        return rows.one(PM_SQL + " WHERE p.id = ?", id);
    }

    // ================================================================ sự cố (runbook: báo lỗi hệ thống / hướng dẫn sai)
    private static final String INCIDENT_SQL = """
            SELECT i.id, i.category, i.description, i.status, i.resolution, a.code AS "alertId",
                   r.full_name AS "reportedBy", c.full_name AS "closedBy", i.created_at AS "createdAt",
                   i.closed_at AS "closedAt", i.trace_id::text AS "traceId"
            FROM incidents i JOIN users r ON r.id = i.reported_by
            LEFT JOIN users c ON c.id = i.closed_by LEFT JOIN alerts a ON a.id = i.alert_id""";

    public record IncidentIn(@NotNull @Pattern(regexp = "SYSTEM_ERROR|WRONG_GUIDANCE|DATA_ISSUE|OTHER") String category,
                             @NotBlank @Size(max = 4000) String description, @Size(max = 32) String alertId) {}

    public record IncidentUpdate(@NotNull @Pattern(regexp = "INVESTIGATING|CLOSED") String status,
                                 @Size(max = 4000) String resolution) {}

    @GetMapping("/incidents")
    public List<Map<String, Object>> incidents(@RequestParam(required = false) String status, CurrentUser user) {
        return status == null ? rows.list(INCIDENT_SQL + " ORDER BY i.created_at DESC")
                : rows.list(INCIDENT_SQL + " WHERE i.status = ? ORDER BY i.created_at DESC", status);
    }

    @PostMapping("/incidents")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createIncident(@Valid @RequestBody IncidentIn body, CurrentUser user, HttpServletRequest req) {
        Object id = tx.execute(s -> {
            Object alertId = body.alertId() == null ? null
                    : rows.require("cảnh báo " + body.alertId(), "SELECT id FROM alerts WHERE code = ?", body.alertId()).get("id");
            Long iid = jdbc.queryForObject("""
                    INSERT INTO incidents (category, reported_by, alert_id, description, trace_id)
                    VALUES (?,?,?,?,?) RETURNING id""", Long.class, body.category(), user.id(), alertId, body.description(), trace(req));
            events.audit(user.id(), "incident.create", "incident", iid, trace(req), Map.of("category", body.category()));
            return iid;
        });
        return rows.one(INCIDENT_SQL + " WHERE i.id = ?", id);
    }

    @PatchMapping("/incidents/{id}")
    public Map<String, Object> updateIncident(@PathVariable long id, @Valid @RequestBody IncidentUpdate body, CurrentUser user,
                                              HttpServletRequest req) {
        user.requireRole(CurrentUser.LEADS);
        if ("CLOSED".equals(body.status()) && (body.resolution() == null || body.resolution().isBlank())) {
            throw ApiException.unprocessable("Đóng sự cố cần ghi cách xử lý.");
        }
        tx.executeWithoutResult(s -> {
            if ("CLOSED".equals(body.status())) {
                rows.require("sự cố chưa đóng", """
                        UPDATE incidents SET status = 'CLOSED', resolution = ?, closed_by = ?, closed_at = now()
                        WHERE id = ? AND status <> 'CLOSED' RETURNING id""", body.resolution(), user.id(), id);
            } else {
                rows.require("sự cố đang mở", "UPDATE incidents SET status = 'INVESTIGATING' WHERE id = ? AND status = 'OPEN' RETURNING id", id);
            }
            events.audit(user.id(), "incident.update", "incident", id, trace(req), Map.of("status", body.status()));
        });
        return rows.one(INCIDENT_SQL + " WHERE i.id = ?", id);
    }

    // ================================================================ người dùng (chỉ đọc)
    @GetMapping("/users")
    public List<Map<String, Object>> users(CurrentUser user) {
        user.requireRole(CurrentUser.LEADS);
        return rows.list("""
                SELECT d.id, d.full_name AS name, d.role_code AS role, a.name AS area, d.is_active AS "isActive"
                FROM v_user_directory d LEFT JOIN areas a ON a.id = d.home_area_id ORDER BY d.role_code, d.full_name""");
    }
}
