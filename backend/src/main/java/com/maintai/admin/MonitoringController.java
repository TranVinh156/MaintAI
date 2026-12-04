package com.maintai.admin;

import com.maintai.common.Rows;
import com.maintai.config.AppProperties;
import com.maintai.ingest.MlClient;
import com.maintai.ops.EventBroadcaster;
import com.maintai.security.CurrentUser;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Giám sát dữ liệu, model, Copilot và hệ thống (in scope: "Hỗ trợ giám sát dữ liệu, chất lượng mô hình"). */
@RestController
@RequestMapping("/api")
@Profile("api")
public class MonitoringController {
    private final Rows rows;
    private final MlClient ml;
    private final EventBroadcaster broadcaster;
    private final AppProperties props;

    public MonitoringController(Rows rows, MlClient ml, EventBroadcaster broadcaster, AppProperties props) {
        this.rows = rows;
        this.ml = ml;
        this.broadcaster = broadcaster;
        this.props = props;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> db = rows.one("SELECT now() AS now, (SELECT version FROM policy_versions WHERE status = 'active') AS policy");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "ok");
        out.put("dbTime", db.get("now"));
        out.put("activePolicy", db.get("policy"));
        out.put("inferenceMode", props.inferenceMode());
        out.put("ingestPaused", props.ingestPaused());
        return out;
    }

    @GetMapping("/monitoring/summary")
    public Map<String, Object> summary(CurrentUser user) {
        Map<String, Object> d = rows.one("""
                SELECT
                  (SELECT count(*) FROM sensor_readings WHERE received_at > now() - interval '24 hours') AS readings_24h,
                  (SELECT count(*) FROM sensor_readings WHERE received_at > now() - interval '24 hours' AND quality_status <> 'VALID') AS bad_24h,
                  (SELECT coalesce(jsonb_object_agg(mode, n), '{}') FROM (SELECT mode, count(*) n FROM predictions
                       WHERE created_at > now() - interval '24 hours' GROUP BY mode) x) AS modes_24h,
                  (SELECT coalesce(jsonb_object_agg(alert_level, n), '{}') FROM (SELECT alert_level, count(*) n FROM predictions
                       WHERE created_at > now() - interval '24 hours' GROUP BY alert_level) x) AS levels_24h,
                  (SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FROM predictions
                       WHERE created_at > now() - interval '24 hours' AND latency_ms IS NOT NULL) AS ml_p95_ms,
                  (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) n FROM machines
                       WHERE decommissioned_on IS NULL GROUP BY status) x) AS machine_status,
                  (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) n FROM alerts GROUP BY status) x) AS alert_status,
                  (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) n FROM briefs GROUP BY status) x) AS brief_status,
                  (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) n FROM outbox_events GROUP BY status) x) AS outbox_status,
                  (SELECT extract(epoch FROM now() - min(created_at))::float8 FROM outbox_events
                       WHERE status IN ('PENDING', 'PROCESSING')) AS outbox_oldest_s,
                  (SELECT coalesce(jsonb_object_agg(coalesce(label::text, 'none'), n), '{}') FROM
                       (SELECT label, count(*) n FROM v_feedback_labels GROUP BY label) x) AS feedback_labels,
                  (SELECT version FROM model_versions WHERE stage = 'production') AS model_version,
                  (SELECT version FROM policy_versions WHERE status = 'active') AS policy_version,
                  (SELECT d.version FROM decision_versions d JOIN policy_versions p ON p.version = d.policy_version
                       WHERE d.status = 'active' AND p.status = 'active') AS decision_version,
                  (SELECT coalesce(jsonb_object_agg(coalesce(alert_source, 'none'), n), '{}') FROM (SELECT alert_source, count(*) n
                       FROM predictions WHERE created_at > now() - interval '24 hours' GROUP BY alert_source) x) AS sources_24h,
                  (SELECT version FROM kb_versions WHERE status = 'active') AS kb_version""");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("readings24h", d.get("readings_24h"));
        data.put("badReadings24h", d.get("bad_24h"));
        data.put("qualityIssues24h", rows.list("""
                SELECT q.rule_code AS rule, count(*) AS n FROM reading_quality_issues q
                JOIN sensor_readings r ON r.id = q.reading_id
                WHERE r.received_at > now() - interval '24 hours' GROUP BY q.rule_code ORDER BY n DESC"""));
        Map<String, Object> model = new LinkedHashMap<>();
        model.put("modelVersion", d.get("model_version"));
        model.put("policyVersion", d.get("policy_version"));
        model.put("decisionVersion", d.get("decision_version"));
        model.put("alertSources24h", d.get("sources_24h"));
        model.put("predictionModes24h", d.get("modes_24h"));
        model.put("alertLevels24h", d.get("levels_24h"));
        model.put("mlLatencyP95Ms", d.get("ml_p95_ms"));
        model.put("feedbackLabels", d.get("feedback_labels"));
        model.put("mlService", ml.health());
        Map<String, Object> copilot = new LinkedHashMap<>();
        copilot.put("kbVersion", d.get("kb_version"));
        copilot.put("briefStatus", d.get("brief_status"));
        copilot.put("outboxStatus", d.get("outbox_status"));
        copilot.put("outboxOldestPendingS", d.get("outbox_oldest_s"));
        Map<String, Object> system = new LinkedHashMap<>();
        system.put("machineStatus", d.get("machine_status"));
        system.put("alertStatus", d.get("alert_status"));
        system.put("sseSubscribers", broadcaster.subscriberCount());
        system.put("inferenceMode", props.inferenceMode());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("data", data);
        out.put("model", model);
        out.put("copilot", copilot);
        out.put("system", system);
        return out;
    }
}
