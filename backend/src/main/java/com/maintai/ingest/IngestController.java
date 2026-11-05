package com.maintai.ingest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.maintai.common.ApiException;
import com.maintai.common.TraceFilter;
import com.maintai.config.AppProperties;
import com.maintai.security.ApiKeyService;
import jakarta.servlet.http.HttpServletRequest;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * UC12 — Gửi dữ liệu cảm biến (Sensor simulator → Nginx → Server).
 *
 * <p>Body: {@code {"machineId":"CNCA0004","seq":1,"measuredAt"?:ISO-8601,"sourceRowId"?:int,
 * "values":{"airTemperatureK","processTemperatureK","rotationalSpeedRpm","torqueNm","toolWearMin"}}}.
 * Sai cấu trúc phong bì (thiếu máy, seq âm, values không phải object...) => 422. Sai bên trong "values" KHÔNG
 * phải lỗi API: đó là việc của data contract — bản ghi lỗi vẫn được lưu làm bằng chứng và gắn cờ (FR-08).
 */
@RestController
@RequestMapping("/api/ingest")
@Profile("api")
public class IngestController {
    private final HotPathService hotPath;
    private final ApiKeyService apiKeys;
    private final AppProperties props;
    private final JdbcTemplate jdbc;

    public IngestController(HotPathService hotPath, ApiKeyService apiKeys, AppProperties props, JdbcTemplate jdbc) {
        this.hotPath = hotPath;
        this.apiKeys = apiKeys;
        this.props = props;
        this.jdbc = jdbc;
    }

    @PostMapping
    public ResponseEntity<Map<String, Object>> ingest(@RequestHeader(value = "X-API-Key", required = false) String key,
                                                      @RequestBody JsonNode body, HttpServletRequest req) {
        apiKeys.requireIngestKey(key);
        if (props.ingestPaused()) {
            // Kill switch của runbook: simulator giữ bản ghi và gửi lại.
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).header("Retry-After", "30")
                    .body(Map.of("detail", "Tạm dừng nhận dữ liệu (INGEST_PAUSED)."));
        }
        return ResponseEntity.ok(hotPath.ingest(parse(body), TraceFilter.of(req), null));
    }

    static HotPathService.Reading parse(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw ApiException.unprocessable("Body phải là JSON object.");
        }
        JsonNode machine = body.get("machineId");
        if (machine == null || !machine.isTextual() || machine.asText().isBlank() || machine.asText().length() > 32) {
            throw ApiException.unprocessable("Trường 'machineId' là bắt buộc (chuỗi, tối đa 32 ký tự).");
        }
        JsonNode seq = body.get("seq");
        if (seq == null || !seq.isIntegralNumber() || !seq.canConvertToLong() || seq.asLong() < 0) {
            throw ApiException.unprocessable("Trường 'seq' phải là số nguyên không âm.");
        }
        OffsetDateTime measuredAt = null;
        JsonNode m = body.get("measuredAt");
        if (m != null && !m.isNull()) {
            try {
                measuredAt = OffsetDateTime.parse(m.asText());
            } catch (DateTimeParseException e) {
                throw ApiException.unprocessable("Trường 'measuredAt' phải là thời điểm ISO-8601 có múi giờ.");
            }
        }
        Integer sourceRow = null;
        JsonNode s = body.get("sourceRowId");
        if (s != null && !s.isNull()) {
            if (!s.isIntegralNumber() || !s.canConvertToInt()) {
                throw ApiException.unprocessable("Trường 'sourceRowId' phải là số nguyên.");
            }
            sourceRow = s.asInt();
        }
        JsonNode values = body.get("values");
        if (values == null || values.isNull()) {
            values = JsonNodeFactory.instance.objectNode();
        } else if (!values.isObject()) {
            throw ApiException.unprocessable("Trường 'values' phải là object.");
        }
        return new HotPathService.Reading(machine.asText(), seq.asLong(), measuredAt, sourceRow, values, body);
    }

    /** Danh sách máy cho simulator: loại máy (L/M/H) và seq cuối đã nhận để tiếp tục sau khi khởi động lại. */
    @GetMapping("/machines")
    public List<Map<String, Object>> machines(@RequestHeader(value = "X-API-Key", required = false) String key) {
        apiKeys.requireIngestKey(key);
        return jdbc.queryForList("""
                SELECT m.code AS "machineId", m.machine_type_code AS "type", a.name AS area,
                       coalesce((SELECT max(seq) FROM sensor_readings r WHERE r.machine_id = m.id), -1) AS "lastSeq"
                FROM machines m JOIN areas a ON a.id = m.area_id
                WHERE m.decommissioned_on IS NULL ORDER BY m.code""");
    }
}
