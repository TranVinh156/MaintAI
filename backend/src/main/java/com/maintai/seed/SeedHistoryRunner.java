package com.maintai.seed;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.config.AppProperties;
import com.maintai.ingest.DataContract;
import com.maintai.ingest.HotPathService;
import com.maintai.ingest.MlClient;
import com.maintai.ingest.PolicyService;
import com.maintai.ops.WorkflowService;
import com.maintai.security.CurrentUser;
import com.maintai.security.UserRepository;
import com.maintai.simulator.Ai4iDataset;
import java.nio.file.Path;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Sinh dữ liệu MOCK chuỗi thời gian qua đúng đường đi của hệ thống, rồi thoát.
 *
 * <p>Khác SQL seed: mọi bản ghi đi qua {@link HotPathService} (data contract → ML → policy → cảnh báo) và mọi thao
 * tác người dùng đi qua {@link WorkflowService} (fn_alert_transition). Dữ liệu mock vì vậy tuân thủ mọi bất biến của
 * DB và dự đoán là kết quả thật của model. Kịch bản khớp dữ liệu mẫu của FE (fe/src/App.tsx):
 * <pre>
 *  CNCA0004 TWF -> đã giao Khu A, chờ tiếp nhận   CNCB0004 HDF -> đã giao Khu B
 *  CNCA0007 TWF -> KTV xử lý xong, đã đóng         CNCC0004 PWF -> mới, chưa ai nhận
 *  CNCD0004 OSF -> KTV Khu D đang xử lý            CNCC0014     -> KTV đánh dấu cảnh báo sai
 *  CNCB0003     -> mất kết nối                     CNCB0010     -> bản ghi lỗi (data quality), đã chuyển cấp
 * </pre>
 * Idempotent: bỏ qua nếu DB đã có bản ghi cảm biến (SEED_FORCE=true để thêm).
 */
@Component
@Profile("seed")
public class SeedHistoryRunner implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(SeedHistoryRunner.class);
    private static final Duration STEP = Duration.ofMinutes(10);
    private static final Map<String, String[]> SCENARIOS = new LinkedHashMap<>();

    static {
        SCENARIOS.put("CNCA0004", new String[] {"TWF", "assign"});
        SCENARIOS.put("CNCA0007", new String[] {"TWF", "complete"});
        SCENARIOS.put("CNCB0004", new String[] {"HDF", "assign"});
        SCENARIOS.put("CNCC0004", new String[] {"PWF", "open"});
        SCENARIOS.put("CNCD0004", new String[] {"OSF", "in_progress"});
        SCENARIOS.put("CNCC0014", new String[] {null, "false_alarm"});
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final HotPathService hotPath;
    private final WorkflowService workflow;
    private final MlClient ml;
    private final PolicyService policies;
    private final UserRepository users;
    private final ObjectMapper json;
    private final AppProperties props;
    private final ApplicationContext context;

    public SeedHistoryRunner(JdbcTemplate jdbc, TransactionTemplate tx, HotPathService hotPath, WorkflowService workflow,
                             MlClient ml, PolicyService policies, UserRepository users, ObjectMapper json,
                             AppProperties props, ApplicationContext context) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.hotPath = hotPath;
        this.workflow = workflow;
        this.ml = ml;
        this.policies = policies;
        this.users = users;
        this.json = json;
        this.props = props;
        this.context = context;
    }

    @Override
    public void run(ApplicationArguments args) throws Exception {
        int code = seed();
        System.exit(SpringApplication.exit(context, () -> code));
    }

    int seed() throws Exception {
        Integer readings = jdbc.queryForObject("SELECT count(*)::int FROM sensor_readings", Integer.class);
        if (readings != null && readings > 0 && !props.seed().force()) {
            log.info("DB đã có dữ liệu cảm biến — bỏ qua (SEED_FORCE=true để thêm).");
            return 0;
        }
        if (jdbc.queryForList("SELECT 1 FROM users WHERE username = 'truongca.b'").isEmpty()) {
            log.error("Thiếu db/seed/mock_data.sql — hãy chạy seed danh mục trước.");
            return 1;
        }
        Random rng = new Random(2026);
        Ai4iDataset data = Ai4iDataset.load(Path.of(props.ai4iPath()));
        log.info("Sinh lịch sử từ dataset {}", data.describe());
        List<Map<String, Object>> machines = jdbc.queryForList("""
                SELECT m.code, m.machine_type_code AS type, a.name AS area,
                       coalesce((SELECT max(seq) FROM sensor_readings r WHERE r.machine_id = m.id), -1) AS last_seq
                FROM machines m JOIN areas a ON a.id = m.area_id
                WHERE m.decommissioned_on IS NULL ORDER BY m.code""");
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MINUTES);
        int steps = Math.max(1, (int) Math.round(props.seed().hours() * 6));
        Map<String, String> alerts = new LinkedHashMap<>();
        Map<String, String> areaOf = new LinkedHashMap<>();

        for (Map<String, Object> m : machines) {
            String code = (String) m.get("code");
            String type = String.valueOf(m.get("type"));
            areaOf.put(code, (String) m.get("area"));
            long seq = ((Number) m.get("last_seq")).longValue();
            boolean stale = "CNCB0003".equals(code);
            List<Ai4iDataset.Row> normal = data.pool(type, false);
            for (int i = steps; i > 0; i--) {
                if (stale && i <= 3) {
                    break; // 30 phút gần nhất không có dữ liệu
                }
                OffsetDateTime at = now.minus(STEP.multipliedBy(i)).minusMinutes(stale ? 4 : 0);
                send(code, ++seq, normal.get(rng.nextInt(normal.size())), at, null);
            }
            String[] scenario = SCENARIOS.get(code);
            if (scenario != null) {
                Ai4iDataset.Row row = findInspectRow(data, type, scenario[0], rng);
                if (row == null) {
                    log.warn("{}: không tìm được dòng AI4I cho kịch bản {}", code, scenario[1]);
                    continue;
                }
                Map<String, Object> out = send(code, seq + 1, row, now.minusMinutes(2), null);
                @SuppressWarnings("unchecked")
                Map<String, Object> alert = (Map<String, Object>) out.get("alert");
                if (alert != null) {
                    alerts.put(code, (String) alert.get("id"));
                }
                log.info("{}: {} -> {}", code, ((Map<?, ?>) out.get("prediction")).get("alertLevel"), alert == null ? "-" : alert.get("id"));
            } else if ("CNCB0010".equals(code)) {
                Map<String, Object> bad = new LinkedHashMap<>(normal.get(rng.nextInt(normal.size())).values());
                bad.remove("torqueNm");
                Map<String, Object> out = send(code, seq + 1, null, now.minusMinutes(3), bad);
                @SuppressWarnings("unchecked")
                Map<String, Object> alert = (Map<String, Object>) out.get("alert");
                alerts.put(code, (String) alert.get("id"));
            } else if (stale) {
                alerts.put(code, tx.execute(s -> {
                    Long mid = jdbc.queryForObject("SELECT id FROM machines WHERE code = 'CNCB0003'", Long.class);
                    jdbc.query("SELECT fn_machine_set_status(?::bigint, 'STALE', 'mock: mất kết nối', ?::uuid)", rs -> null,
                            mid, UUID.randomUUID());
                    Long alertId = jdbc.queryForObject(
                            "SELECT alert_id FROM fn_alert_open(?::bigint, 'CONNECTION_LOST', 'SYSTEM', NULL, NULL, ?::uuid)",
                            Long.class, mid, UUID.randomUUID());
                    return jdbc.queryForObject("SELECT code FROM alerts WHERE id = ?", String.class, alertId);
                }));
            }
        }

        Map<String, CurrentUser> leads = Map.of("Khu A", users.loadByUsername("truongca.a"), "Khu B", users.loadByUsername("truongca.b"),
                "Khu C", users.loadByUsername("truongca.c"), "Khu D", users.loadByUsername("truongca.d"));
        Map<String, CurrentUser> techs = Map.of("Khu A", users.loadByUsername("ktv.an"), "Khu B", users.loadByUsername("ktv.giang"),
                "Khu C", users.loadByUsername("ktv.hoa"), "Khu D", users.loadByUsername("ktv.khanh"));

        for (var e : SCENARIOS.entrySet()) {
            String machine = e.getKey();
            String action = e.getValue()[1];
            String alertCode = alerts.get(machine);
            if (alertCode == null || "open".equals(action)) {
                continue;
            }
            String area = areaOf.get(machine);
            @SuppressWarnings("unchecked")
            List<String> checklist = ((List<Map<String, Object>>) workflow.alertChecklist(alertCode).get("items"))
                    .stream().map(i -> (String) i.get("id")).toList();
            Map<String, Object> wo = workflow.assign(alertCode, area, "Kiểm tra và xử lý " + machine, checklist,
                    "CNCA0004".equals(machine) ? "Ưu tiên kiểm tra trước khi kết thúc ca." : "", leads.get(area), UUID.randomUUID());
            String woCode = (String) wo.get("id");
            switch (action) {
                case "in_progress" -> workflow.acknowledge(woCode, techs.get(area), UUID.randomUUID());
                case "complete" -> {
                    workflow.acknowledge(woCode, techs.get(area), UUID.randomUUID());
                    workflow.complete(woCode, "Dao mòn mép cắt, đã thay dao mới và chạy thử đạt.", checklist,
                            "DETECTED_AND_FIXED", techs.get(area), UUID.randomUUID());
                }
                case "false_alarm" -> {
                    workflow.acknowledge(woCode, techs.get(area), UUID.randomUUID());
                    workflow.falseAlert(woCode, "Đã kiểm tra kỹ dụng cụ và trục chính, không thấy bất thường.",
                        techs.get(area), UUID.randomUUID());
                }
                default -> { }
            }
            log.info("{} {} -> {} ({})", machine, alertCode, woCode, action);
        }
        if (alerts.containsKey("CNCB0010")) {
            workflow.escalate(alerts.get("CNCB0010"), "Bản ghi thiếu mô-men xoắn, cần kiểm tra cảm biến.", leads.get("Khu B"),
                    UUID.randomUUID());
        }
        Map<String, Object> n = jdbc.queryForMap("""
                SELECT (SELECT count(*) FROM sensor_readings) AS readings, (SELECT count(*) FROM alerts) AS alerts,
                       (SELECT count(*) FROM work_orders) AS work_orders, (SELECT count(*) FROM outbox_events) AS outbox""");
        log.info("Xong: {} bản ghi, {} cảnh báo, {} lệnh công việc, {} event outbox (worker sẽ sinh brief).",
                n.get("readings"), n.get("alerts"), n.get("work_orders"), n.get("outbox"));
        return 0;
    }

    /** Chọn dòng mà model thật cho INSPECT (và đúng loại hỏng nếu yêu cầu). */
    private Ai4iDataset.Row findInspectRow(Ai4iDataset data, String type, String wantFt, Random rng) {
        List<Ai4iDataset.Row> candidates = new ArrayList<>();
        for (String ft : wantFt != null ? new String[] {wantFt} : new String[] {"OSF", "PWF", "HDF", "TWF"}) {
            candidates.addAll(data.withLabel(type, ft));
        }
        Collections.shuffle(candidates, rng);
        PolicyService.Policy policy = policies.active();
        for (Ai4iDataset.Row row : candidates.subList(0, Math.min(80, candidates.size()))) {
            JsonNode values = json.valueToTree(row.values());
            DataContract.Result cr = DataContract.check(values, null, OffsetDateTime.now(ZoneOffset.UTC), List.of(), null);
            if (!"VALID".equals(cr.qualityStatus())) {
                continue;
            }
            try {
                MlClient.Result r = ml.predict(cr.modelRecord(type), false);
                if (!r.ok() || policy == null || !"INSPECT".equals(policy.level(r.riskScore()))) {
                    continue;
                }
                if (wantFt == null || wantFt.equals(r.topFailureType())) {
                    return row;
                }
            } catch (MlClient.MlUnavailable e) {
                log.warn("ML không khả dụng: kịch bản chỉ dựa trên Rule Engine");
                return candidates.isEmpty() ? null : candidates.get(0);
            }
        }
        return null;
    }

    private Map<String, Object> send(String machine, long seq, Ai4iDataset.Row row, OffsetDateTime at, Map<String, Object> override) {
        Map<String, Object> values = override != null ? override : row.values();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("machineId", machine);
        body.put("seq", seq);
        body.put("sourceRowId", row == null ? null : row.udi());
        body.put("measuredAt", at.toString());
        body.put("values", values);
        JsonNode raw = json.valueToTree(body);
        return hotPath.ingest(new HotPathService.Reading(machine, seq, at, row == null ? null : row.udi(),
                raw.get("values"), raw), UUID.randomUUID(), at);
    }
}
